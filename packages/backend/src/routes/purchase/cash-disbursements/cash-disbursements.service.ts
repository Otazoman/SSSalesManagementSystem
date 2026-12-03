import { CashDisbursementsRepository } from "./cash-disbursements.repository";
import {
  LinkCashDisbursementPayload,
  RegisterCashDisbursementPayload,
  SearchCashDisbursementsQuery,
} from "./cash-disbursements.schema";
import { PaymentRepository } from "../payment/payment.repository";
import { PaymentReconciliationService } from "../payment/payment-reconciliation.service";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { withBom, buildCsvContent, csvField } from "../../../platform/csv/csv-writer";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { assertPartnerNotSuspended } from "../../../platform/partners/suspended-partner";
import { isPaymentDisbursementWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { RECONCILIATION_TARGET_TYPES, startReconciliationApproval } from "../../../workflow-engine/start-reconciliation-approval";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { createDb } from "../../../platform/db/create-db";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { autoPostJournal } from "../../../platform/journal/auto-post-journal";
import { isJournalSourcePosted } from "../../../platform/journal/journal-sources";
import { RefundsRepository } from "../../sales/refunds/refunds.repository";
import * as schema from "../../../db/schema";
import { and, eq, inArray, sum } from "drizzle-orm";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

export const RESOURCE_KEY = "purchase_cash_disbursements";

/**
 * REQ-030 手順3b: 単体支払。何の支払か決まっていない支払(取引先+支払日+金額+方法+摘要)を登録し、後から支払へ紐づけて消込する。
 * 単体入金(sales/cash-receipts)と同じ形:
 * - 登録した時(支払消込の承認が有効なら承認された時)に「仮払金 / 現金預金」の仕訳を自動で起こす
 * - 支払へ紐づけると支払消込(cash_disbursement_id 有)を作り、その時(承認が有効なら承認された時)に「買掛金 / 仮払金」を自動で起こす
 * - 仕訳にした単体支払は削除できず、振替の仕訳を作った紐づけは解除できない
 * 支払への紐づけは、今の支払消込の処理(PaymentReconciliationService)をそのまま使う(未消込額を超える紐づけはできない)
 */
export class CashDisbursementsService {
  private repo: CashDisbursementsRepository;
  private scope: RequestScope;

  constructor(repo: CashDisbursementsRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // REQ-030 手順4b: 返金してもらった額(承認済み・承認申請中)を添える(返してもらっていない残りだけ支払へ紐づけ・返金を登録できる)
  async list(query: SearchCashDisbursementsQuery, d1?: D1Database) {
    const rows = await this.repo.findMany(query);
    if (!d1 || rows.length === 0) return rows;
    const refunded = await createDb(d1)
      .select({ sourceId: schema.refunds.sourceId, total: sum(schema.refunds.amount) })
      .from(schema.refunds)
      .where(
        and(
          eq(schema.refunds.sourceType, "CASH_DISBURSEMENT"),
          inArray(schema.refunds.sourceId, rows.map((r) => r.id)),
          inArray(schema.refunds.approvalStatus, ["APPROVED", "PENDING"]),
        ),
      )
      .groupBy(schema.refunds.sourceId);
    const byId = new Map(refunded.map((r) => [r.sourceId, Number(r.total || 0)]));
    return rows.map((r) => ({ ...r, refundedAmount: byId.get(r.id) ?? 0 }));
  }

  async getById(id: string) {
    const disbursement = await this.repo.findById(id);
    if (!disbursement) throw new NotFoundError("対象の単体支払が見つかりません");
    return disbursement;
  }

  async register(c: AppContext, body: RegisterCashDisbursementPayload) {
    if (!(await this.repo.partnerExists(body.partnerId))) {
      throw new BadRequestError(`取引先[${body.partnerId}]が見つかりません`);
    }
    await assertPartnerNotSuspended(c.env.DB, body.partnerId);
    const disbursementDate = new Date(body.disbursementDate);
    if (Number.isNaN(disbursementDate.getTime())) throw new BadRequestError("支払日が不正です");

    const operator = await this.repo.getFallbackOperatorId(c);
    const id = await resolveConfiguredDocumentId(c, "cash_disbursement", (candidate) => this.repo.existsId(candidate), null);
    const now = new Date();
    // 支払消込の承認が ON の時は「申請中」で登録し、承認の申請を作る(承認されるまで支払への紐づけ・仕訳はできない)
    const approvalEnabled = await isPaymentDisbursementWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    const workflowTx = approvalEnabled ? recordWritesForBatch(this.repo, this.scope.db) : null;
    await (workflowTx?.repo ?? this.repo).insert({
      id,
      approvalStatus: approvalEnabled ? "PENDING" : "APPROVED",
      partnerId: body.partnerId,
      disbursementDate,
      amount: body.amount,
      method: body.method ?? "BANK_TRANSFER",
      memo: body.memo || null,
      status: "UNLINKED",
      paymentHeaderId: null,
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
          targetType: RECONCILIATION_TARGET_TYPES.cashDisbursement,
          targetId: id,
          amount: body.amount,
          comment: `単体支払[${id}] ¥${body.amount.toLocaleString()} の承認申請`,
        },
        workflowTx!,
      );
    }

    c.executionCtx.waitUntil(
      logAuditEvent(c, "CREATE_CASH_DISBURSEMENT", RESOURCE_KEY, id, null, {
        ...body,
        id,
        approvalStatus: approvalEnabled ? "PENDING" : "APPROVED",
      }),
    );
    if (approvalEnabled) {
      return { success: true, id, message: "単体支払を登録し、承認を申請しました(承認されると仕訳を作り、支払へ紐づけできます)" };
    }
    // 仮払金(仮払金 / 現金預金)の仕訳を自動で起こす
    const journal = await autoPostJournal({
      db: c.env.DB,
      dbJournal: c.env.DB_JOURNAL,
      kind: "cash_disbursement",
      sourceRefId: id,
      performedById: operator,
    });
    return { success: true, id, message: `単体支払を登録しました(${journal.note})`, journalPosted: journal.posted };
  }

  // 支払へ紐づけて消込する。①未紐づけの場合のみ紐づけ済みにする(二重紐づけ防止)→②今の支払消込を実行。②に失敗した場合は紐づけを元に戻す
  async link(c: AppContext, id: string, body: LinkCashDisbursementPayload) {
    const disbursement = await this.getById(id);
    if (disbursement.status === "LINKED") throw new BadRequestError("この単体支払は既に支払へ紐づけ済みです");
    if (disbursement.approvalStatus !== "APPROVED") {
      throw new BadRequestError("承認されていない単体支払は支払へ紐づけできません");
    }

    const paymentRepo = new PaymentRepository(c.env.DB);
    const payment = await paymentRepo.findHeaderById(body.paymentHeaderId);
    if (!payment) throw new NotFoundError("紐づけ先の支払が見つかりません");
    if (payment.partnerId !== disbursement.partnerId) {
      throw new BadRequestError("単体支払の取引先と支払の取引先が一致しません");
    }

    // REQ-030 手順4b: 返金してもらった分(承認申請中を含む)を引いた残りだけを紐づける
    const linkAmount = disbursement.amount - (await new RefundsRepository(c.env.DB).sumBySource("CASH_DISBURSEMENT", id));
    if (linkAmount <= 0) throw new BadRequestError("全額の返金を受けた単体支払は、支払へ紐づけできません");

    const operator = await this.repo.getFallbackOperatorId(c);
    if (!(await this.repo.markLinked(id, body.paymentHeaderId, operator))) {
      throw new BadRequestError("この単体支払は既に支払へ紐づけ済みです");
    }

    try {
      const result = await new PaymentReconciliationService(paymentRepo, this.scope).recordDisbursement(
        c,
        body.paymentHeaderId,
        {
          paidDate: disbursement.disbursementDate.toISOString(),
          amount: linkAmount,
          method: disbursement.method as "BANK_TRANSFER" | "CASH" | "OTHER",
          memo: `単体支払[${id}]${disbursement.memo ? ` ${disbursement.memo}` : ""}`,
        },
        id,
      );
      c.executionCtx.waitUntil(
        logAuditEvent(c, "LINK_CASH_DISBURSEMENT", RESOURCE_KEY, id, disbursement, {
          paymentHeaderId: body.paymentHeaderId,
          reconciliationStatus: result.reconciliationStatus,
        }),
      );
      if ("approvalPending" in result && result.approvalPending) {
        return { ...result, message: "単体支払を支払へ紐づけ、承認を申請しました(承認されると消込に反映し、仕訳を作ります)" };
      }
      // 仮払金の振替(買掛金 / 仮払金)の仕訳を自動で起こす
      const linked = await paymentRepo.findDisbursementByCashDisbursementId(id);
      const journal = linked
        ? await autoPostJournal({
            db: c.env.DB,
            dbJournal: c.env.DB_JOURNAL,
            kind: "cash_disbursement_link",
            sourceRefId: linked.id,
            performedById: operator,
          })
        : { posted: false, note: "仕訳を作れませんでした" };
      return { ...result, message: `単体支払を支払へ紐づけて消込しました(${journal.note})`, journalPosted: journal.posted };
    } catch (err) {
      await this.repo.revertLinked(id, operator);
      throw err;
    }
  }

  /**
   * 支払への紐づけの解除。紐づけで作った支払消込を取り消し(支払消込の承認が有効なら取消の承認を申請し)、単体支払を未紐づけに戻す。
   * 振替の仕訳を作った紐づけは解除できない。単体支払そのものの仕訳(仮払金)はそのまま残る
   */
  async unlink(c: AppContext, id: string) {
    const disbursement = await this.getById(id);
    if (disbursement.status !== "LINKED" || !disbursement.paymentHeaderId) {
      throw new BadRequestError("この単体支払は支払へ紐づけられていません");
    }
    const paymentRepo = new PaymentRepository(c.env.DB);
    const linked = await paymentRepo.findDisbursementByCashDisbursementId(id);
    if (!linked) {
      // 紐づけの支払消込が無い(差戻しで既に戻っている等)時は、単体支払だけ未紐づけに戻す
      const operator = await this.repo.getFallbackOperatorId(c);
      await this.repo.revertLinked(id, operator);
      c.executionCtx.waitUntil(
        logAuditEvent(c, "UNLINK_CASH_DISBURSEMENT", RESOURCE_KEY, id, disbursement, { paymentHeaderId: disbursement.paymentHeaderId }),
      );
      return { success: true, message: "単体支払の紐づけを解除しました" };
    }
    const result = await new PaymentReconciliationService(paymentRepo, this.scope).cancelDisbursement(c, linked.paymentHeaderId, linked.id, {
      viaCashDisbursement: true,
    });
    c.executionCtx.waitUntil(
      logAuditEvent(c, "UNLINK_CASH_DISBURSEMENT", RESOURCE_KEY, id, disbursement, {
        paymentHeaderId: linked.paymentHeaderId,
        disbursementId: linked.id,
        approvalPending: "approvalPending" in result ? result.approvalPending : false,
      }),
    );
    return {
      ...result,
      message:
        "approvalPending" in result && result.approvalPending
          ? "紐づけの解除を申請しました(承認されると解除します)"
          : "単体支払の紐づけを解除しました",
    };
  }

  // 未紐づけの単体支払のみ削除できる(紐づけ済みは支払の消込に反映済みのため削除不可)。仕訳にした単体支払も削除できない
  async remove(c: AppContext, id: string) {
    const disbursement = await this.getById(id);
    if (disbursement.status === "LINKED") {
      throw new BadRequestError("支払へ紐づけ済みの単体支払は削除できません");
    }
    if (disbursement.approvalStatus === "PENDING") {
      throw new BadRequestError("承認申請中の単体支払は削除できません(申請を取り下げてから削除してください)");
    }
    // REQ-030 手順4b: 返金を登録した単体支払は削除できない(返金を先に削除する)
    if ((await new RefundsRepository(c.env.DB).sumBySource("CASH_DISBURSEMENT", id, ["APPROVED", "PENDING", "REMANDED"])) > 0) {
      throw new BadRequestError("返金を登録した単体支払は削除できません(返金を削除してから削除してください)");
    }
    if (await isJournalSourcePosted(createDb(c.env.DB), "cash_disbursement", id)) {
      throw new BadRequestError("この単体支払は既に仕訳になっているため削除できません。仕訳を反対仕訳で戻してから削除してください");
    }
    await this.repo.delete(id);
    if (disbursement.approvalStatus === "REMANDED") {
      await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(
        createDb(c.env.DB),
        RECONCILIATION_TARGET_TYPES.cashDisbursement,
        id,
      );
    }
    c.executionCtx.waitUntil(logAuditEvent(c, "DELETE_CASH_DISBURSEMENT", RESOURCE_KEY, id, disbursement, null));
    return { success: true, message: "単体支払を削除しました" };
  }

  async exportCsv(c: AppContext, query: SearchCashDisbursementsQuery) {
    const rows = await this.repo.findMany(query);
    c.executionCtx.waitUntil(
      logAuditEvent(c, "EXPORT_CASH_DISBURSEMENTS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, { recordCount: rows.length }),
    );
    const headers = ["id", "partnerId", "disbursementDate", "amount", "method", "status", "paymentHeaderId", "memo"];
    const lines = rows.map((r) =>
      [
        csvField(r.id),
        csvField(r.partnerId),
        csvField(r.disbursementDate.toISOString().slice(0, 10)),
        r.amount,
        csvField(r.method),
        csvField(r.status),
        csvField(r.paymentHeaderId ?? ""),
        csvField(r.memo ?? ""),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, lines));
  }
}
