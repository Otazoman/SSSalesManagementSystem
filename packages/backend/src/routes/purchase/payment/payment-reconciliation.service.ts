import { assertAdvancePaymentNotConsumed, syncAdvanceFromPayment } from "../../../platform/documents/advance-settlement";
import { assertPaymentApprovedIfRequired } from "./payment-approval.service";
import { PaymentRepository } from "./payment.repository";
import { RESOURCE_KEY } from "./payment-constants";
import { PaymentDisbursementPayload } from "./payment.schema";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { isPaymentDisbursementWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { RECONCILIATION_TARGET_TYPES, startReconciliationApproval } from "../../../workflow-engine/start-reconciliation-approval";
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
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { createDb } from "../../../platform/db/create-db";
import { isJournalSourcePosted } from "../../../platform/journal/journal-sources";
import { CashDisbursementsRepository } from "../cash-disbursements/cash-disbursements.repository";
import { autoPostJournal } from "../../../platform/journal/auto-post-journal";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item10 Phase5: 手動消込(支払実績記録)を担当する。銀行データCSV自動取込・全銀形式対応は
// 別フェーズのため対象外(画面からの手入力のみ)
export class PaymentReconciliationService {
  private repo: PaymentRepository;
  private scope: RequestScope;

  constructor(repo: PaymentRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // cashDisbursementId: 単体支払の紐づけから呼ぶ時だけ指定する(REQ-030 手順3b。仕訳で単体支払由来の支払消込を見分けるため)
  async recordDisbursement(
    c: AppContext,
    paymentHeaderId: string,
    body: PaymentDisbursementPayload,
    cashDisbursementId?: string,
  ) {
    const header = await this.repo.findHeaderById(paymentHeaderId);
    if (!header) throw new NotFoundError("対象の支払が見つかりません");
    // REQ-026: 支払の承認が ON の時は、承認済みの支払だけ記録できる
    await assertPaymentApprovedIfRequired(c, header, "支払を記録");
    const amount = Number(body.amount) || 0;
    // REQ-018: 支払の消込の承認が ON の時は、承認申請中の支払も未消込額から引く(承認待ちの間に二重に記録しないように)
    const approvalEnabled = await isPaymentDisbursementWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    const pendingAmount = approvalEnabled ? await this.repo.sumPendingAmount(paymentHeaderId) : 0;
    const currentReconciled = await this.repo.sumReconciledAmount(paymentHeaderId);
    const remaining = remainingUnreconciledAmount(header.totalAmount, currentReconciled, pendingAmount);
    // 単体支払の紐づけ・承認が ON の時は、未消込額を超える支払は記録しない(REQ-030 手順4b: 承認が OFF の時は、超えた分を仮払金(単体支払)にする)
    if (amount > remaining && (cashDisbursementId || approvalEnabled)) {
      throw new BadRequestError(
        `支払額(¥${amount.toLocaleString()})が支払の未消込額(¥${remaining.toLocaleString()}${pendingAmount > 0 ? "、承認待ちを除く" : ""})を超えています` +
          (cashDisbursementId ? "" : "。超える分は単体支払として登録してください"),
      );
    }
    // BUG-094: 0円の記録は、未消込額が0円で未完了の支払(相殺・赤伝などで支払額が0円)を完了にする時だけ受け付ける
    if (amount < 0 || (amount === 0 && remaining > 0)) {
      throw new BadRequestError("支払額は1円以上で入力してください(0円で完了にできるのは、未消込額が0円の支払だけです)");
    }
    if (amount === 0 && header.reconciliationStatus === "RECONCILED") {
      throw new BadRequestError("この支払は既に消込済みです");
    }
    if (approvalEnabled && amount === 0 && pendingAmount > 0) {
      throw new BadRequestError("承認待ちの支払があるため、0円で完了にできません");
    }
    // REQ-030 手順4b: 合計がマイナスの支払は、仕入先からの返金を登録すると消込済みになる(0円の支払では完了にしない)
    if (amount === 0 && header.totalAmount < 0) {
      throw new BadRequestError("合計がマイナスの支払は、支払ではなく仕入先からの返金を登録してください(返金で残りが0円になると消込済みになります)");
    }

    // REQ-030 手順4b: 支払の不足を、差額として消込に含める
    const adjustment = body.adjustment ?? null;
    if (adjustment) {
      assertReconciliationAdjustment({
        kind: "支払",
        linked: Boolean(cashDisbursementId),
        amount,
        remaining,
        pendingAmount,
        adjustmentAmount: adjustment.amount,
      });
    }
    const adjustmentAmount = adjustment?.amount ?? 0;

    const opId = await this.repo.getFallbackOperatorId(c);
    const disbursementId = crypto.randomUUID();

    // REQ-018: 承認が ON の時は「申請中」で書き込み、承認の申請を作る。支払の消込額・消込状態は承認されるまで変えない
    if (approvalEnabled) {
      const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
      await workflowTx.repo.insertDisbursement({
        id: disbursementId,
        paymentHeaderId,
        paidDate: new Date(body.paidDate),
        amount,
        method: body.method || "BANK_TRANSFER",
        memo: body.memo || null,
        cashDisbursementId: cashDisbursementId ?? null,
        adjustmentAmount,
        adjustmentReason: adjustment?.reason ?? null,
        reconciledById: opId,
        reconciledAt: new Date(),
        approvalStatus: "PENDING",
      });
      await startReconciliationApproval(
        c,
        {
          targetType: RECONCILIATION_TARGET_TYPES.paymentDisbursement,
          targetId: disbursementId,
          amount: amount + adjustmentAmount,
          comment: `支払[${paymentHeaderId}]の消込 ¥${amount.toLocaleString()}${adjustment ? `(差額 ¥${adjustmentAmount.toLocaleString()} を含めて消込)` : ""} の承認申請`,
        },
        workflowTx,
      );
      c.executionCtx.waitUntil(
        logAuditEvent(c, "RECORD_PAYMENT_DISBURSEMENT", RESOURCE_KEY, paymentHeaderId, header, {
          disbursementId,
          amount,
          adjustment,
          approvalStatus: "PENDING",
        }),
      );
      return {
        success: true,
        message: "支払を記録し、承認を申請しました(承認されると消込に反映します)",
        reconciledAmount: header.reconciledAmount,
        reconciliationStatus: header.reconciliationStatus,
        approvalPending: true,
      };
    }

    // REQ-030 手順4b: 未消込額を超える分は消込にせず、同じ取引先の単体支払(仮払金)として登録する(入金の BUG-051 と同じ)
    const { reconcileAmount, excessAmount } = splitByRemaining(amount, remaining);
    const cashDisbursementsRepo = new CashDisbursementsRepository(c.env.DB);
    const excessCashDisbursementId =
      excessAmount > 0
        ? await resolveConfiguredDocumentId(c, "cash_disbursement", (id) => cashDisbursementsRepo.existsId(id), null)
        : null;
    const reconciledAmount = reconciledAmountAfterRecord(currentReconciled, reconcileAmount, adjustmentAmount);
    const reconciliationStatus = reconciliationStatusOf(reconciledAmount, header.totalAmount);

    const tx = recordWritesForBatch(this.repo, this.scope.db);
    if (reconcileAmount > 0 || excessAmount === 0) {
      await tx.repo.insertDisbursement({
        id: disbursementId,
        paymentHeaderId,
        paidDate: new Date(body.paidDate),
        amount: reconcileAmount,
        method: body.method || "BANK_TRANSFER",
        memo: body.memo || null,
        cashDisbursementId: cashDisbursementId ?? null,
        adjustmentAmount,
        adjustmentReason: adjustment?.reason ?? null,
        reconciledById: opId,
        reconciledAt: new Date(),
      });
    }
    if (excessCashDisbursementId) {
      const now = new Date();
      await tx.include(cashDisbursementsRepo).insert({
        id: excessCashDisbursementId,
        partnerId: header.partnerId,
        disbursementDate: new Date(body.paidDate),
        amount: excessAmount,
        method: body.method || "BANK_TRANSFER",
        memo: `支払[${paymentHeaderId}]の過払い${body.memo ? ` ${body.memo}` : ""}`,
        status: "UNLINKED",
        paymentHeaderId: null,
        linkedAt: null,
        createdBy: opId,
        createdAt: now,
        updatedBy: opId,
        updatedAt: now,
      });
    }
    await tx.repo.updateHeader(paymentHeaderId, {
      reconciledAmount,
      reconciliationStatus,
      updatedBy: opId,
      updatedAt: new Date(),
    });
    await tx.commit();
    // REQ-030 手順7: 前受請求・前払の支払なら、元の受注・発注の前受済・前払済を付け直す
    await syncAdvanceFromPayment(c.env.DB, paymentHeaderId);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "RECORD_PAYMENT_DISBURSEMENT", RESOURCE_KEY, paymentHeaderId, header, {
        disbursementId,
        amount: body.amount,
        adjustment,
        reconciledAmount,
        reconciliationStatus,
        excessAmount,
        excessCashDisbursementId,
      }),
    );

    // REQ-030 手順4b: 差額の仕訳(買掛金 / 理由ごとの勘定)と、超えた分の単体支払の仕訳(仮払金 / 現金預金)を自動で起こす
    const adjustmentJournal =
      adjustmentAmount > 0
        ? await autoPostJournal({
            db: c.env.DB,
            dbJournal: c.env.DB_JOURNAL,
            kind: "payment_disbursement_adjustment",
            sourceRefId: disbursementId,
            performedById: opId,
            companySettings: c.env.COMPANY_SETTINGS,
          })
        : null;
    const excessJournal = excessCashDisbursementId
      ? await autoPostJournal({
          db: c.env.DB,
          dbJournal: c.env.DB_JOURNAL,
          kind: "cash_disbursement",
          sourceRefId: excessCashDisbursementId,
          performedById: opId,
        })
      : null;

    return {
      success: true,
      message: excessCashDisbursementId
        ? `支払消込を記録しました(未消込額を超えた ¥${excessAmount.toLocaleString()} は仮払金(単体支払 ${excessCashDisbursementId})として登録しました。${excessJournal?.note ?? ""})`
        : adjustmentJournal
          ? `支払消込を記録し、差額 ¥${adjustmentAmount.toLocaleString()} を消込に含めました(差額の${adjustmentJournal.note})`
          : "支払消込を記録しました",
      reconciledAmount,
      reconciliationStatus,
      excessAmount,
      excessCashDisbursementId,
    };
  }

  /**
   * REQ-030 手順2: 支払消込の取消。承認機能(支払消込の承認)が有効なら取消の承認を申請し(申請中は取消申請中)、無効ならすぐに取り消す。
   * 取り消すと支払消込の行を消し、支払の消込額・消込状態を計算し直す。既に仕訳にした支払消込は取り消せない。
   */
  // viaCashDisbursement: 単体支払の紐づけの解除から呼ぶ時だけ true(単体支払から作った支払消込は、支払の画面からは取り消せない)
  async cancelDisbursement(
    c: AppContext,
    paymentHeaderId: string,
    disbursementId: string,
    options: { viaCashDisbursement?: boolean } = {},
  ) {
    const header = await this.repo.findHeaderById(paymentHeaderId);
    if (!header) throw new NotFoundError("対象の支払データが見つかりません");
    const disbursement = await this.repo.findDisbursementById(disbursementId);
    if (!disbursement || disbursement.paymentHeaderId !== paymentHeaderId) {
      throw new NotFoundError("対象の支払消込が見つかりません");
    }
    assertReconciliationCancellable({
      noun: "支払消込",
      linkedDocumentLabel: "単体支払",
      linkedDocumentId: disbursement.cashDisbursementId ?? null,
      approvalStatus: disbursement.approvalStatus,
      viaLinkedDocument: Boolean(options.viaCashDisbursement),
    });

    // 差し戻された支払消込(消込額に数えていない)は、そのまま消す。残っている差戻しの申請も閉じる
    if (disbursement.approvalStatus === "REMANDED") {
      const tx = recordWritesForBatch(this.repo, this.scope.db);
      await tx.repo.deleteDisbursement(disbursement.id);
      await tx.commit();
      await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(
        createDb(c.env.DB),
        RECONCILIATION_TARGET_TYPES.paymentDisbursement,
        disbursement.id,
      );
      c.executionCtx.waitUntil(
        logAuditEvent(c, "CANCEL_PAYMENT_DISBURSEMENT", RESOURCE_KEY, paymentHeaderId, disbursement, {
          disbursementId: disbursement.id,
        }),
      );
      return { success: true, message: "差し戻された支払消込を削除しました" };
    }

    // REQ-030 手順7: 前払の支払の元の発注で仕入を作った後は、支払消込を取り消せない(前渡金を充当済みのため)
    await assertAdvancePaymentNotConsumed(c.env.DB, paymentHeaderId, "支払消込を取り消す");
    if (await isJournalSourcePosted(createDb(c.env.DB), "payment_disbursement", disbursement.id)) {
      throw new BadRequestError("この支払消込は既に仕訳になっているため取り消せません。仕訳を反対仕訳で戻してから取り消してください");
    }
    // REQ-030 手順4b: 差額の仕訳を作った支払消込は取り消せない
    if (
      disbursement.adjustmentAmount > 0 &&
      (await isJournalSourcePosted(createDb(c.env.DB), "payment_disbursement_adjustment", disbursement.id))
    ) {
      throw new BadRequestError("この支払消込の差額は既に仕訳になっているため取り消せません。仕訳を反対仕訳で戻してから取り消してください");
    }
    // REQ-030 手順3b: 単体支払の紐づけの仕訳(仮払金の振替)を作った後は、紐づけを解除できない
    if (
      disbursement.cashDisbursementId &&
      (await isJournalSourcePosted(createDb(c.env.DB), "cash_disbursement_link", disbursement.id))
    ) {
      throw new BadRequestError("この紐づけは既に仕訳(仮払金の振替)になっているため解除できません");
    }

    if (await isPaymentDisbursementWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)) {
      const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
      await workflowTx.repo.updateDisbursementApprovalStatus(disbursement.id, "PENDING_DELETION");
      await startReconciliationApproval(
        c,
        {
          targetType: RECONCILIATION_TARGET_TYPES.paymentDisbursement,
          targetId: disbursement.id,
          amount: disbursement.amount,
          comment: `支払[${paymentHeaderId}]の消込 ¥${disbursement.amount.toLocaleString()} の取消の承認申請`,
          requestType: "DELETE",
        },
        workflowTx,
      );
      c.executionCtx.waitUntil(
        logAuditEvent(c, "REQUEST_CANCEL_PAYMENT_DISBURSEMENT", RESOURCE_KEY, paymentHeaderId, disbursement, {
          disbursementId: disbursement.id,
        }),
      );
      return {
        success: true,
        message: "支払消込の取消を申請しました(承認されると取り消します)",
        approvalPending: true,
      };
    }

    const opId = await this.repo.getFallbackOperatorId(c);
    // REQ-030 手順4b: 差額も一緒に取り消す(合計がマイナスの支払もあるため、0 で切らない)
    const reconciledAmount = reconciledAmountAfterCancel(
      await this.repo.sumReconciledAmount(paymentHeaderId),
      disbursement.amount,
      disbursement.adjustmentAmount,
    );
    const reconciliationStatus = reconciliationStatusOf(reconciledAmount, header.totalAmount);
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.deleteDisbursement(disbursement.id);
    if (disbursement.cashDisbursementId) {
      await tx.include(new CashDisbursementsRepository(c.env.DB)).revertLinked(disbursement.cashDisbursementId, opId);
    }
    await tx.repo.updateHeader(paymentHeaderId, { reconciledAmount, reconciliationStatus, updatedBy: opId, updatedAt: new Date() });
    await tx.commit();
    // REQ-030 手順7: 前受請求・前払の支払なら、元の受注・発注の前受済・前払済を付け直す
    await syncAdvanceFromPayment(c.env.DB, paymentHeaderId);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "CANCEL_PAYMENT_DISBURSEMENT", RESOURCE_KEY, paymentHeaderId, disbursement, {
        disbursementId: disbursement.id,
        reconciledAmount,
        reconciliationStatus,
      }),
    );
    return { success: true, message: "支払消込を取り消しました", reconciledAmount, reconciliationStatus };
  }
}
