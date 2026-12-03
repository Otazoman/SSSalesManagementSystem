import { CashReceiptsRepository } from "./cash-receipts.repository";
import { LinkCashReceiptPayload, RegisterCashReceiptPayload, SearchCashReceiptsQuery } from "./cash-receipts.schema";
import { BillingRepository } from "../billing/billing.repository";
import { BillingReconciliationService } from "../billing/billing-reconciliation.service";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { withBom, buildCsvContent, csvField } from "../../../platform/csv/csv-writer";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { assertPartnerNotSuspended } from "../../../platform/partners/suspended-partner";
import { isCashReceiptWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { RECONCILIATION_TARGET_TYPES, startReconciliationApproval } from "../../../workflow-engine/start-reconciliation-approval";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { createDb } from "../../../platform/db/create-db";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { autoPostJournal } from "../../../platform/journal/auto-post-journal";
import { isJournalSourcePosted } from "../../../platform/journal/journal-sources";
import { RefundsRepository } from "../refunds/refunds.repository";
import * as schema from "../../../db/schema";
import { and, eq, inArray, sum } from "drizzle-orm";
import type { AppContext } from "../../../platform/http/app-context";
import { createRequestScope } from "../../../platform/http/request-scope";
import type { RequestScope } from "../../../platform/http/request-scope";

export const RESOURCE_KEY = "sales_cash_receipts";

// 追加要望L-1-a: 単体入金。請求を介さずに入金(取引先+入金日+金額+方法+摘要)を登録し、
// 後から請求へ紐づけて消込する。支払の単体入力(K-5-3)と対称の運用。
// 請求への紐づけは既存の入金消込ロジック(BillingReconciliationService)をそのまま使う。
// 仕訳は既存の入金消込・支払と同じく自動起票しない
export class CashReceiptsService {
  private repo: CashReceiptsRepository;
  private scope: RequestScope;

  constructor(repo: CashReceiptsRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // REQ-030 手順4a: 返金した額(承認済み・承認申請中)を添える(返していない残りだけ請求へ紐づけ・返金できる)
  async list(query: SearchCashReceiptsQuery, d1?: D1Database) {
    const rows = await this.repo.findMany(query);
    if (!d1 || rows.length === 0) return rows;
    const db = createDb(d1);
    const refunded = await db
      .select({ sourceId: schema.refunds.sourceId, total: sum(schema.refunds.amount) })
      .from(schema.refunds)
      .where(
        and(
          eq(schema.refunds.sourceType, "CASH_RECEIPT"),
          inArray(schema.refunds.sourceId, rows.map((r) => r.id)),
          inArray(schema.refunds.approvalStatus, ["APPROVED", "PENDING"]),
        ),
      )
      .groupBy(schema.refunds.sourceId);
    const byId = new Map(refunded.map((r) => [r.sourceId, Number(r.total || 0)]));
    return rows.map((r) => ({ ...r, refundedAmount: byId.get(r.id) ?? 0 }));
  }

  async getById(id: string) {
    const receipt = await this.repo.findById(id);
    if (!receipt) throw new NotFoundError("対象の入金が見つかりません");
    return receipt;
  }

  async register(c: AppContext, body: RegisterCashReceiptPayload) {
    if (!(await this.repo.partnerExists(body.partnerId))) {
      throw new BadRequestError(`取引先[${body.partnerId}]が見つかりません`);
    }
    await assertPartnerNotSuspended(c.env.DB, body.partnerId);
    const receiptDate = new Date(body.receiptDate);
    if (Number.isNaN(receiptDate.getTime())) throw new BadRequestError("入金日が不正です");

    const operator = await this.repo.getFallbackOperatorId(c);
    const id = await resolveConfiguredDocumentId(c, "cash_receipt", (candidate) => this.repo.existsId(candidate), null);
    const now = new Date();
    // REQ-018: 入金の承認が ON の時は「申請中」で登録し、承認の申請を作る(承認されるまで請求への紐づけ・仕訳はできない)
    const approvalEnabled = await isCashReceiptWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    // TSK-017: 承認の申請を作る時は、入金と申請の書き込みを1回の batch で行う
    const workflowTx = approvalEnabled ? recordWritesForBatch(this.repo, this.scope.db) : null;
    await (workflowTx?.repo ?? this.repo).insert({
      id,
      approvalStatus: approvalEnabled ? "PENDING" : "APPROVED",
      partnerId: body.partnerId,
      receiptDate,
      amount: body.amount,
      method: body.method ?? "BANK_TRANSFER",
      memo: body.memo || null,
      status: "UNLINKED",
      billingHeaderId: null,
      linkedAt: null,
      createdBy: operator,
      createdAt: now,
      updatedBy: operator,
      updatedAt: now,
    });

    if (approvalEnabled) {
      await startReconciliationApproval(
        c,
        {
          targetType: RECONCILIATION_TARGET_TYPES.cashReceipt,
          targetId: id,
          amount: body.amount,
          comment: `単体入金[${id}] ¥${body.amount.toLocaleString()} の承認申請`,
        },
        workflowTx!,
      );
    }

    c.executionCtx.waitUntil(
      logAuditEvent(c, "CREATE_CASH_RECEIPT", RESOURCE_KEY, id, null, {
        ...body,
        id,
        approvalStatus: approvalEnabled ? "PENDING" : "APPROVED",
      }),
    );
    if (approvalEnabled) {
      return { success: true, id, message: "入金を登録し、承認を申請しました(承認されると仕訳を作り、請求へ紐づけできます)" };
    }
    // REQ-030 手順3: 仮受金(現金預金 / 仮受金)の仕訳を自動で起こす
    const journal = await autoPostJournal({
      db: c.env.DB,
      dbJournal: c.env.DB_JOURNAL,
      kind: "cash_receipt",
      sourceRefId: id,
      performedById: operator,
    });
    return { success: true, id, message: `入金を登録しました(${journal.note})`, journalPosted: journal.posted };
  }

  // 請求へ紐づけて消込する。①未紐づけの場合のみ紐づけ済みにする(二重紐づけ防止)→②既存の入金消込を実行。
  // ②に失敗した場合は紐づけを元に戻す
  async link(c: AppContext, id: string, body: LinkCashReceiptPayload) {
    const receipt = await this.getById(id);
    if (receipt.status === "LINKED") throw new BadRequestError("この入金は既に請求へ紐づけ済みです");
    // REQ-018: 承認されていない(申請中・差戻し)単体入金は紐づけない
    if (receipt.approvalStatus !== "APPROVED") {
      throw new BadRequestError("承認されていない入金は請求へ紐づけできません");
    }

    const billingRepo = new BillingRepository(c.env.DB);
    const billing = await billingRepo.findHeaderById(body.billingHeaderId);
    if (!billing) throw new NotFoundError("紐づけ先の請求が見つかりません");
    if (billing.partnerId !== receipt.partnerId) {
      throw new BadRequestError("入金の取引先と請求の取引先が一致しません");
    }

    // REQ-030 手順4a: 返金した分(承認申請中を含む)を引いた残りだけを紐づける
    const refunded = await new RefundsRepository(c.env.DB).sumBySource("CASH_RECEIPT", id);
    const linkAmount = receipt.amount - refunded;
    if (linkAmount <= 0) throw new BadRequestError("全額を返金した入金は、請求へ紐づけできません");

    const operator = await this.repo.getFallbackOperatorId(c);
    if (!(await this.repo.markLinked(id, body.billingHeaderId, operator))) {
      throw new BadRequestError("この入金は既に請求へ紐づけ済みです");
    }

    try {
      const result = await new BillingReconciliationService(billingRepo, createRequestScope(c, () => billingRepo.getFallbackOperatorId(c))).recordPaymentReceipt(c, body.billingHeaderId, {
        receivedDate: receipt.receiptDate.toISOString(),
        amount: linkAmount,
        method: receipt.method as "BANK_TRANSFER" | "CASH" | "OTHER",
        memo: `単体入金[${id}]${receipt.memo ? ` ${receipt.memo}` : ""}`,
      }, id);
      c.executionCtx.waitUntil(
        logAuditEvent(c, "LINK_CASH_RECEIPT", RESOURCE_KEY, id, receipt, {
          billingHeaderId: body.billingHeaderId,
          reconciliationStatus: result.reconciliationStatus,
        }),
      );
      if ("approvalPending" in result && result.approvalPending) {
        return { ...result, message: "入金を請求へ紐づけ、承認を申請しました(承認されると消込に反映し、仕訳を作ります)" };
      }
      // REQ-030 手順3: 仮受金の振替(仮受金 / 売掛金)の仕訳を自動で起こす
      const linked = await billingRepo.findPaymentReceiptByCashReceiptId(id);
      const journal = linked
        ? await autoPostJournal({
            db: c.env.DB,
            dbJournal: c.env.DB_JOURNAL,
            kind: "cash_receipt_link",
            sourceRefId: linked.id,
            performedById: operator,
          })
        : { posted: false, note: "仕訳を作れませんでした" };
      return { ...result, message: `入金を請求へ紐づけて消込しました(${journal.note})`, journalPosted: journal.posted };
    } catch (err) {
      await this.repo.revertLinked(id, operator);
      throw err;
    }
  }

  /**
   * REQ-030 手順2: 単体入金の紐づけの解除。紐づけで作った請求への入金を取り消し(承認機能が有効なら取消の承認を申請し)、
   * 単体入金を未紐づけに戻す(請求の入金消込の取消と同じ処理を使う)。単体入金そのものの仕訳(前受金)はそのまま残る
   */
  async unlink(c: AppContext, id: string) {
    const receipt = await this.getById(id);
    if (receipt.status !== "LINKED" || !receipt.billingHeaderId) {
      throw new BadRequestError("この入金は請求へ紐づけられていません");
    }
    const billingRepo = new BillingRepository(c.env.DB);
    const paymentReceipt = await billingRepo.findPaymentReceiptByCashReceiptId(id);
    if (!paymentReceipt) {
      // 紐づけの入金が無い(差戻しで既に戻っている等)時は、単体入金だけ未紐づけに戻す
      const operator = await this.repo.getFallbackOperatorId(c);
      await this.repo.revertLinked(id, operator);
      c.executionCtx.waitUntil(logAuditEvent(c, "UNLINK_CASH_RECEIPT", RESOURCE_KEY, id, receipt, { billingHeaderId: receipt.billingHeaderId }));
      return { success: true, message: "入金の紐づけを解除しました" };
    }
    const result = await new BillingReconciliationService(billingRepo, createRequestScope(c, () => billingRepo.getFallbackOperatorId(c))).cancelPaymentReceipt(
      c,
      paymentReceipt.billingHeaderId,
      paymentReceipt.id,
      { viaCashReceipt: true },
    );
    c.executionCtx.waitUntil(
      logAuditEvent(c, "UNLINK_CASH_RECEIPT", RESOURCE_KEY, id, receipt, {
        billingHeaderId: paymentReceipt.billingHeaderId,
        paymentReceiptId: paymentReceipt.id,
        approvalPending: "approvalPending" in result ? result.approvalPending : false,
      }),
    );
    return {
      ...result,
      message:
        "approvalPending" in result && result.approvalPending
          ? "紐づけの解除を申請しました(承認されると解除します)"
          : "入金の紐づけを解除しました",
    };
  }

  // 未紐づけの入金のみ削除できる(紐づけ済みは請求の消込に反映済みのため削除不可)
  async remove(c: AppContext, id: string) {
    const receipt = await this.getById(id);
    if (receipt.status === "LINKED") {
      throw new BadRequestError("請求へ紐づけ済みの入金は削除できません");
    }
    // REQ-018: 承認申請中の入金は、申請を取り下げてから削除する
    if (receipt.approvalStatus === "PENDING") {
      throw new BadRequestError("承認申請中の入金は削除できません(申請を取り下げてから削除してください)");
    }
    // REQ-030 手順4a: 返金がある入金は削除できない(返金を先に削除する)
    if ((await new RefundsRepository(c.env.DB).sumBySource("CASH_RECEIPT", id, ["APPROVED", "PENDING", "REMANDED"])) > 0) {
      throw new BadRequestError("返金を登録した入金は削除できません(返金を削除してから削除してください)");
    }
    // REQ-030 手順3: 仕訳を作った入金は削除できない(仕訳を反対仕訳で戻してから)
    if (await isJournalSourcePosted(createDb(c.env.DB), "cash_receipt", id)) {
      throw new BadRequestError("この入金は既に仕訳になっているため削除できません。仕訳を反対仕訳で戻してから削除してください");
    }
    await this.repo.delete(id);
    if (receipt.approvalStatus === "REMANDED") {
      await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(createDb(c.env.DB), RECONCILIATION_TARGET_TYPES.cashReceipt, id);
    }
    c.executionCtx.waitUntil(logAuditEvent(c, "DELETE_CASH_RECEIPT", RESOURCE_KEY, id, receipt, null));
    return { success: true, message: "入金を削除しました" };
  }

  async exportCsv(c: AppContext, query: SearchCashReceiptsQuery) {
    const rows = await this.repo.findMany(query);
    c.executionCtx.waitUntil(
      logAuditEvent(c, "EXPORT_CASH_RECEIPTS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, { recordCount: rows.length }),
    );
    const headers = ["id", "partnerId", "receiptDate", "amount", "method", "status", "billingHeaderId", "memo"];
    const lines = rows.map((r) =>
      [
        csvField(r.id),
        csvField(r.partnerId),
        csvField(r.receiptDate.toISOString().slice(0, 10)),
        r.amount,
        csvField(r.method),
        csvField(r.status),
        csvField(r.billingHeaderId ?? ""),
        csvField(r.memo ?? ""),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, lines));
  }
}
