import { assertAdvanceBillingNotConsumed, syncAdvanceFromBilling } from "../../../platform/documents/advance-settlement";
import { BillingRepository } from "./billing.repository";
import { RESOURCE_KEY } from "./billing-constants";
import { PaymentReceiptPayload } from "./billing.schema";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { reconciliationStatusOf } from "../../../platform/reconciliation/reconciliation-status";
import { assertReconciliationAdjustment } from "../../../platform/reconciliation/reconciliation-adjustment";
import { assertReconciliationCancellable } from "../../../platform/reconciliation/reconciliation-cancel-guard";
import {
  remainingUnreconciledAmount,
  reconciledAmountAfterCancel,
  reconciledAmountAfterRecord,
  splitByRemaining,
} from "../../../platform/reconciliation/reconciliation-amounts";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { CashReceiptsRepository } from "../cash-receipts/cash-receipts.repository";
import { isCashReceiptWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { RECONCILIATION_TARGET_TYPES, startReconciliationApproval } from "../../../workflow-engine/start-reconciliation-approval";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { createDb } from "../../../platform/db/create-db";
import { isJournalSourcePosted } from "../../../platform/journal/journal-sources";
import { autoPostJournal } from "../../../platform/journal/auto-post-journal";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item8 Phase4: 手動消込(入金記録)を担当する。銀行データCSV自動取込・全銀形式対応は別フェーズのため
// 対象外(画面からの手入力のみ)
export class BillingReconciliationService {
  private repo: BillingRepository;
  private scope: RequestScope;

  constructor(repo: BillingRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // cashReceiptId: 単体入金の紐づけから呼ぶ場合のみ指定する(V-4: 仕訳で単体入金由来の入金消込を判別するため)
  async recordPaymentReceipt(
    c: AppContext,
    billingHeaderId: string,
    body: PaymentReceiptPayload,
    cashReceiptId?: string,
  ) {
    const header = await this.repo.findHeaderById(billingHeaderId);
    if (!header) throw new NotFoundError("対象の請求が見つかりません");
    // BUG-051: 請求書を発行する前(下書き)の請求には入金を記録しない
    if (header.status === "DRAFT") {
      throw new BadRequestError("未発行(下書き)の請求には入金を記録できません。請求書を発行してから記録してください");
    }
    // REQ-017: 承認申請中・承認済み(まだ発行していない)の請求にも入金は記録しない(発行してから)
    if (header.status === "PENDING_APPROVAL" || header.status === "APPROVED") {
      throw new BadRequestError("請求書を発行する前の請求には入金を記録できません。承認後に請求書を発行してから記録してください");
    }

    const amount = Number(body.amount) || 0;
    const currentReconciled = await this.repo.sumReconciledAmount(billingHeaderId);
    // REQ-018: 入金の承認が ON の時は、承認申請中の入金も未消込額から引く(承認待ちの間に二重に記録しないように)
    const approvalEnabled = await isCashReceiptWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    const pendingAmount = approvalEnabled ? await this.repo.sumPendingAmount(billingHeaderId) : 0;
    const remaining = remainingUnreconciledAmount(header.totalAmount, currentReconciled, pendingAmount);
    // BUG-051: 単体入金の紐づけは1件の入金をそのまま1つの請求へ消し込むため、未消込額を超える場合は紐づけない
    // (紐づけなければ前受金のまま残り、売上の仕訳で充当できる)
    if (cashReceiptId && amount > remaining) {
      throw new BadRequestError(
        `入金額(¥${amount.toLocaleString()})が請求の未消込額(¥${remaining.toLocaleString()})を超えているため紐づけできません`,
      );
    }
    // BUG-094: 0円の記録は、未消込額が0円で未完了の請求(相殺・赤伝などで請求額が0円)を完了にする時だけ受け付ける
    // (単体入金の紐づけは入金の金額をそのまま使うため対象外)
    if (!cashReceiptId) {
      if (amount < 0 || (amount === 0 && remaining > 0)) {
        throw new BadRequestError("入金額は1円以上で入力してください(0円で完了にできるのは、未消込額が0円の請求だけです)");
      }
      if (amount === 0 && header.reconciliationStatus === "RECONCILED") {
        throw new BadRequestError("この請求は既に消込済みです");
      }
      // REQ-018: 承認が ON の時は、未消込額を超える入金は記録しない(承認待ちの間に未消込額が変わるため、前受金への振り分けをしない)
      if (approvalEnabled && amount > remaining) {
        throw new BadRequestError(
          `入金額(¥${amount.toLocaleString()})が請求の未消込額(承認待ちの入金を除く ¥${remaining.toLocaleString()})を超えています。` +
            "超える分は単体入金として登録してください",
        );
      }
      if (approvalEnabled && amount === 0 && pendingAmount > 0) {
        throw new BadRequestError("承認待ちの入金があるため、0円で完了にできません");
      }
      // REQ-030 手順4a: 合計がマイナスの請求は、返金を登録すると消込済みになる(0円の入金では完了にしない)
      if (amount === 0 && header.totalAmount < 0) {
        throw new BadRequestError("合計がマイナスの請求は、入金ではなく返金を登録してください(返金で残りが0円になると消込済みになります)");
      }
    }

    // REQ-030 手順4a: 入金の不足を、差額として消込に含める
    const adjustment = body.adjustment ?? null;
    if (adjustment) {
      assertReconciliationAdjustment({
        kind: "入金",
        linked: Boolean(cashReceiptId),
        amount,
        remaining,
        pendingAmount,
        adjustmentAmount: adjustment.amount,
      });
    }

    if (approvalEnabled) {
      return this.recordPendingPaymentReceipt(c, header, body, amount, cashReceiptId, adjustment);
    }
    // BUG-051: 請求額を超える分は消込にせず、同じ取引先の単体入金(前受金)として登録する
    // (超過分まで消込にすると、入金の仕訳で売掛金がマイナスになるため)
    const { reconcileAmount, excessAmount: advanceAmount } = splitByRemaining(amount, remaining);

    const opId = await this.repo.getFallbackOperatorId(c);
    const receiptId = crypto.randomUUID();
    const cashReceiptsRepo = new CashReceiptsRepository(c.env.DB);
    const advanceCashReceiptId =
      advanceAmount > 0
        ? await resolveConfiguredDocumentId(c, "cash_receipt", (id) => cashReceiptsRepo.existsId(id), null)
        : null;

    const adjustmentAmount = adjustment?.amount ?? 0;
    const reconciledAmount = reconciledAmountAfterRecord(currentReconciled, reconcileAmount, adjustmentAmount);
    const reconciliationStatus = reconciliationStatusOf(reconciledAmount, header.totalAmount);

    // 入金消込・前受金・請求の集計を1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    if (reconcileAmount > 0 || advanceAmount === 0) {
      await tx.repo.insertPaymentReceipt({
        id: receiptId,
        billingHeaderId,
        receivedDate: new Date(body.receivedDate),
        amount: reconcileAmount,
        method: body.method || "BANK_TRANSFER",
        memo: body.memo || null,
        cashReceiptId: cashReceiptId ?? null,
        adjustmentAmount,
        adjustmentReason: adjustment?.reason ?? null,
        reconciledById: opId,
        reconciledAt: new Date(),
      });
    }
    if (advanceCashReceiptId) {
      const now = new Date();
      await tx.include(cashReceiptsRepo).insert({
        id: advanceCashReceiptId,
        partnerId: header.partnerId,
        receiptDate: new Date(body.receivedDate),
        amount: advanceAmount,
        method: body.method || "BANK_TRANSFER",
        memo: `請求[${billingHeaderId}]の超過入金${body.memo ? ` ${body.memo}` : ""}`,
        status: "UNLINKED",
        billingHeaderId: null,
        linkedAt: null,
        createdBy: opId,
        createdAt: now,
        updatedBy: opId,
        updatedAt: now,
      });
    }
    await tx.repo.updateHeader(billingHeaderId, {
      reconciledAmount,
      reconciliationStatus,
      updatedBy: opId,
      updatedAt: new Date(),
    });
    await tx.commit();
    // REQ-030 手順7: 前受請求・前払の支払なら、元の受注・発注の前受済・前払済を付け直す
    await syncAdvanceFromBilling(c.env.DB, billingHeaderId);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "RECORD_BILLING_PAYMENT_RECEIPT", RESOURCE_KEY, billingHeaderId, header, {
        receiptId,
        amount: body.amount,
        adjustment,
        reconciledAmount,
        reconciliationStatus,
        advanceAmount,
        advanceCashReceiptId,
      }),
    );

    // REQ-030 手順4a: 差額の仕訳(理由ごとの勘定 / 売掛金)を自動で起こす
    const adjustmentJournal =
      adjustmentAmount > 0
        ? await autoPostJournal({
            db: c.env.DB,
            dbJournal: c.env.DB_JOURNAL,
            kind: "payment_receipt_adjustment",
            sourceRefId: receiptId,
            performedById: opId,
            companySettings: c.env.COMPANY_SETTINGS,
          })
        : null;
    // REQ-030 手順3: 超えた分で作った単体入金は、仮受金の仕訳を自動で起こす
    const advanceJournal = advanceCashReceiptId
      ? await autoPostJournal({
          db: c.env.DB,
          dbJournal: c.env.DB_JOURNAL,
          kind: "cash_receipt",
          sourceRefId: advanceCashReceiptId,
          performedById: opId,
        })
      : null;
    return {
      success: true,
      message:
        advanceAmount > 0
          ? `入金消込を記録しました(請求額を超えた ¥${advanceAmount.toLocaleString()} は仮受金(単体入金 ${advanceCashReceiptId})として登録しました。${advanceJournal?.note ?? ""})`
          : adjustmentJournal
            ? `入金消込を記録し、差額 ¥${adjustmentAmount.toLocaleString()} を消込に含めました(差額の${adjustmentJournal.note})`
            : "入金消込を記録しました",
      reconciledAmount,
      reconciliationStatus,
      // BUG-051: 前受金として登録した金額と単体入金の番号(超過が無ければ 0 / null)
      advanceAmount,
      advanceCashReceiptId,
    };
  }

  // REQ-018: 承認が ON の時の記録。入金を「申請中」で書き込み、承認の申請を作る。請求の消込額・消込状態は承認されるまで変えない
  private async recordPendingPaymentReceipt(
    c: AppContext,
    header: NonNullable<Awaited<ReturnType<BillingRepository["findHeaderById"]>>>,
    body: PaymentReceiptPayload,
    amount: number,
    cashReceiptId: string | undefined,
    adjustment: { reason: "FEE" | "DISCOUNT" | "OTHER"; amount: number } | null = null,
  ) {
    const opId = await this.repo.getFallbackOperatorId(c);
    const receiptId = crypto.randomUUID();
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.insertPaymentReceipt({
      id: receiptId,
      billingHeaderId: header.id,
      receivedDate: new Date(body.receivedDate),
      amount,
      method: body.method || "BANK_TRANSFER",
      memo: body.memo || null,
      cashReceiptId: cashReceiptId ?? null,
      adjustmentAmount: adjustment?.amount ?? 0,
      adjustmentReason: adjustment?.reason ?? null,
      reconciledById: opId,
      reconciledAt: new Date(),
      approvalStatus: "PENDING",
    });
    await startReconciliationApproval(
      c,
      {
        targetType: RECONCILIATION_TARGET_TYPES.paymentReceipt,
        targetId: receiptId,
        amount: amount + (adjustment?.amount ?? 0),
        comment: `請求[${header.id}]への入金 ¥${amount.toLocaleString()}${adjustment ? `(差額 ¥${adjustment.amount.toLocaleString()} を含めて消込)` : ""} の承認申請`,
      },
      workflowTx,
    );

    c.executionCtx.waitUntil(
      logAuditEvent(c, "RECORD_BILLING_PAYMENT_RECEIPT", RESOURCE_KEY, header.id, header, {
        receiptId,
        amount,
        approvalStatus: "PENDING",
      }),
    );
    return {
      success: true,
      message: "入金を記録し、承認を申請しました(承認されると消込に反映します)",
      reconciledAmount: header.reconciledAmount,
      reconciliationStatus: header.reconciliationStatus,
      advanceAmount: 0,
      advanceCashReceiptId: null,
      approvalPending: true,
    };
  }

  /**
   * REQ-030 手順2: 入金消込の取消。承認機能(入金の承認)が有効なら取消の承認を申請し(申請中は取消申請中)、無効ならすぐに取り消す。
   * 取り消すと入金の行を消し、請求の消込額・消込状態を計算し直す。既に仕訳にした入金は取り消せない。
   * viaCashReceipt: 単体入金の紐づけの解除から呼ぶ時だけ true(単体入金から作った入金は、請求の画面からは取り消せない)
   */
  async cancelPaymentReceipt(
    c: AppContext,
    billingHeaderId: string,
    receiptId: string,
    options: { viaCashReceipt?: boolean } = {},
  ) {
    const header = await this.repo.findHeaderById(billingHeaderId);
    if (!header) throw new NotFoundError("対象の請求データが見つかりません");
    const receipt = await this.repo.findPaymentReceiptById(receiptId);
    if (!receipt || receipt.billingHeaderId !== billingHeaderId) {
      throw new NotFoundError("対象の入金が見つかりません");
    }
    assertReconciliationCancellable({
      noun: "入金",
      linkedDocumentLabel: "単体入金",
      linkedDocumentId: receipt.cashReceiptId ?? null,
      approvalStatus: receipt.approvalStatus,
      viaLinkedDocument: Boolean(options.viaCashReceipt),
    });

    const opId = await this.repo.getFallbackOperatorId(c);
    const cashReceiptsRepo = new CashReceiptsRepository(c.env.DB);

    // 差し戻された入金(消込額に数えていない)は、そのまま消す。残っている差戻しの申請も閉じる
    if (receipt.approvalStatus === "REMANDED") {
      const tx = recordWritesForBatch(this.repo, this.scope.db);
      await tx.repo.deletePaymentReceipt(receipt.id);
      await tx.commit();
      await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(
        createDb(c.env.DB),
        RECONCILIATION_TARGET_TYPES.paymentReceipt,
        receipt.id,
      );
      c.executionCtx.waitUntil(
        logAuditEvent(c, "CANCEL_BILLING_PAYMENT_RECEIPT", RESOURCE_KEY, billingHeaderId, receipt, { receiptId: receipt.id }),
      );
      return { success: true, message: "差し戻された入金を削除しました" };
    }

    // REQ-030 手順7: 前受請求の元の受注で売上を作った後は、入金を取り消せない(前受金を充当済みのため)
    await assertAdvanceBillingNotConsumed(c.env.DB, billingHeaderId, "入金を取り消す");
    if (await isJournalSourcePosted(createDb(c.env.DB), "payment_receipt", receipt.id)) {
      throw new BadRequestError("この入金は既に仕訳になっているため取り消せません。仕訳を反対仕訳で戻してから取り消してください");
    }
    // REQ-030 手順4a: 差額の仕訳を作った入金は取り消せない
    if (receipt.adjustmentAmount > 0 && (await isJournalSourcePosted(createDb(c.env.DB), "payment_receipt_adjustment", receipt.id))) {
      throw new BadRequestError("この入金の差額は既に仕訳になっているため取り消せません。仕訳を反対仕訳で戻してから取り消してください");
    }
    // REQ-030 手順3: 単体入金の紐づけの仕訳(仮受金の振替)を作った後は、紐づけを解除できない
    if (receipt.cashReceiptId && (await isJournalSourcePosted(createDb(c.env.DB), "cash_receipt_link", receipt.id))) {
      throw new BadRequestError("この紐づけは既に仕訳(仮受金の振替)になっているため解除できません");
    }

    if (await isCashReceiptWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)) {
      const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
      await workflowTx.repo.updatePaymentReceiptApprovalStatus(receipt.id, "PENDING_DELETION");
      await startReconciliationApproval(
        c,
        {
          targetType: RECONCILIATION_TARGET_TYPES.paymentReceipt,
          targetId: receipt.id,
          amount: receipt.amount,
          comment: `請求[${billingHeaderId}]への入金 ¥${receipt.amount.toLocaleString()} の取消の承認申請`,
          requestType: "DELETE",
        },
        workflowTx,
      );
      c.executionCtx.waitUntil(
        logAuditEvent(c, "REQUEST_CANCEL_BILLING_PAYMENT_RECEIPT", RESOURCE_KEY, billingHeaderId, receipt, {
          receiptId: receipt.id,
        }),
      );
      return {
        success: true,
        message: "入金の取消を申請しました(承認されると取り消します)",
        approvalPending: true,
      };
    }

    // REQ-030 手順4a: 差額も一緒に取り消す(合計がマイナスの請求もあるため、0 で切らない)
    const reconciledAmount = reconciledAmountAfterCancel(
      await this.repo.sumReconciledAmount(billingHeaderId),
      receipt.amount,
      receipt.adjustmentAmount,
    );
    const reconciliationStatus = reconciliationStatusOf(reconciledAmount, header.totalAmount);
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.deletePaymentReceipt(receipt.id);
    if (receipt.cashReceiptId) {
      await tx.include(cashReceiptsRepo).revertLinked(receipt.cashReceiptId, opId);
    }
    await tx.repo.updateHeader(billingHeaderId, { reconciledAmount, reconciliationStatus, updatedBy: opId, updatedAt: new Date() });
    await tx.commit();
    // REQ-030 手順7: 前受請求・前払の支払なら、元の受注・発注の前受済・前払済を付け直す
    await syncAdvanceFromBilling(c.env.DB, billingHeaderId);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "CANCEL_BILLING_PAYMENT_RECEIPT", RESOURCE_KEY, billingHeaderId, receipt, {
        receiptId: receipt.id,
        reconciledAmount,
        reconciliationStatus,
      }),
    );
    return { success: true, message: "入金消込を取り消しました", reconciledAmount, reconciliationStatus };
  }
}
