import { assertPaymentApprovedIfRequired } from "./payment-approval.service";
import { Context } from "hono";
import { PaymentRepository } from "./payment.repository";
import { RESOURCE_KEY } from "./payment-constants";
import { PaymentDisbursementPayload } from "./payment.schema";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { isPaymentDisbursementWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { RECONCILIATION_TARGET_TYPES, startReconciliationApproval } from "../../../workflow-engine/start-reconciliation-approval";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { createDb } from "../../../platform/db/create-db";
import { isJournalSourcePosted } from "../../../platform/journal/journal-sources";
import { CashDisbursementsRepository } from "../cash-disbursements/cash-disbursements.repository";

// Item10 Phase5: 手動消込(支払実績記録)を担当する。銀行データCSV自動取込・全銀形式対応は
// 別フェーズのため対象外(画面からの手入力のみ)
export class PaymentReconciliationService {
  private repo: PaymentRepository;

  constructor(repo: PaymentRepository) {
    this.repo = repo;
  }

  // cashDisbursementId: 単体支払の紐づけから呼ぶ時だけ指定する(REQ-030 手順3b。仕訳で単体支払由来の支払消込を見分けるため)
  async recordDisbursement(
    c: Context,
    paymentHeaderId: string,
    body: PaymentDisbursementPayload,
    cashDisbursementId?: string,
  ) {
    const header = await this.repo.findHeaderById(paymentHeaderId);
    if (!header) throw new NotFoundError("対象の支払が見つかりません");
    // REQ-026: 支払の承認が ON の時は、承認済みの支払だけ記録できる
    await assertPaymentApprovedIfRequired(c, header, "支払を記録");
    // BUG-051: 支払額を超える支払は記録しない(仕入側には単体の前渡金の仕組みが無いため)
    const amount = Number(body.amount) || 0;
    // REQ-018: 支払の消込の承認が ON の時は、承認申請中の支払も未消込額から引く(承認待ちの間に二重に記録しないように)
    const approvalEnabled = await isPaymentDisbursementWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    const pendingAmount = approvalEnabled ? await this.repo.sumPendingAmount(paymentHeaderId) : 0;
    const remaining = Math.max(
      header.totalAmount - (await this.repo.sumReconciledAmount(paymentHeaderId)) - pendingAmount,
      0,
    );
    if (amount > remaining) {
      throw new BadRequestError(
        `支払額(¥${amount.toLocaleString()})が支払の未消込額(¥${remaining.toLocaleString()})を超えています`,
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

    const opId = await this.repo.getFallbackOperatorId(c);
    const disbursementId = crypto.randomUUID();

    // REQ-018: 承認が ON の時は「申請中」で書き込み、承認の申請を作る。支払の消込額・消込状態は承認されるまで変えない
    if (approvalEnabled) {
      const workflowTx = recordWritesForBatch(this.repo);
      await workflowTx.repo.insertDisbursement({
        id: disbursementId,
        paymentHeaderId,
        paidDate: new Date(body.paidDate),
        amount,
        method: body.method || "BANK_TRANSFER",
        memo: body.memo || null,
        cashDisbursementId: cashDisbursementId ?? null,
        reconciledById: opId,
        reconciledAt: new Date(),
        approvalStatus: "PENDING",
      });
      await startReconciliationApproval(
        c,
        {
          targetType: RECONCILIATION_TARGET_TYPES.paymentDisbursement,
          targetId: disbursementId,
          amount,
          comment: `支払[${paymentHeaderId}]の消込 ¥${amount.toLocaleString()} の承認申請`,
        },
        workflowTx,
      );
      c.executionCtx.waitUntil(
        logAuditEvent(c, "RECORD_PAYMENT_DISBURSEMENT", RESOURCE_KEY, paymentHeaderId, header, {
          disbursementId,
          amount,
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

    await this.repo.insertDisbursement({
      id: disbursementId,
      paymentHeaderId,
      paidDate: new Date(body.paidDate),
      amount,
      method: body.method || "BANK_TRANSFER",
      memo: body.memo || null,
      cashDisbursementId: cashDisbursementId ?? null,
      reconciledById: opId,
      reconciledAt: new Date(),
    });

    const reconciledAmount = await this.repo.sumReconciledAmount(paymentHeaderId);
    const reconciliationStatus =
      reconciledAmount >= header.totalAmount
        ? "RECONCILED"
        : reconciledAmount > 0
          ? "PARTIALLY_RECONCILED"
          : "UNRECONCILED";

    await this.repo.updateHeader(paymentHeaderId, {
      reconciledAmount,
      reconciliationStatus,
      updatedBy: opId,
      updatedAt: new Date(),
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "RECORD_PAYMENT_DISBURSEMENT", RESOURCE_KEY, paymentHeaderId, header, {
        disbursementId,
        amount: body.amount,
        reconciledAmount,
        reconciliationStatus,
      }),
    );

    return {
      success: true,
      message: "支払消込を記録しました",
      reconciledAmount,
      reconciliationStatus,
    };
  }

  /**
   * REQ-030 手順2: 支払消込の取消。承認機能(支払消込の承認)が有効なら取消の承認を申請し(申請中は取消申請中)、無効ならすぐに取り消す。
   * 取り消すと支払消込の行を消し、支払の消込額・消込状態を計算し直す。既に仕訳にした支払消込は取り消せない。
   */
  // viaCashDisbursement: 単体支払の紐づけの解除から呼ぶ時だけ true(単体支払から作った支払消込は、支払の画面からは取り消せない)
  async cancelDisbursement(
    c: Context,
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
    if (disbursement.cashDisbursementId && !options.viaCashDisbursement) {
      throw new BadRequestError(
        `この支払消込は単体支払[${disbursement.cashDisbursementId}]の紐づけで作られています。単体支払の一覧で紐づけを解除してください`,
      );
    }
    if (disbursement.approvalStatus === "PENDING") {
      throw new BadRequestError("承認申請中の支払消込は取り消せません。支払消込の申請を取り下げてください");
    }
    if (disbursement.approvalStatus === "PENDING_DELETION") {
      throw new BadRequestError("この支払消込は既に取消を申請中です");
    }

    // 差し戻された支払消込(消込額に数えていない)は、そのまま消す。残っている差戻しの申請も閉じる
    if (disbursement.approvalStatus === "REMANDED") {
      const tx = recordWritesForBatch(this.repo);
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

    if (await isJournalSourcePosted(createDb(c.env.DB), "payment_disbursement", disbursement.id)) {
      throw new BadRequestError("この支払消込は既に仕訳になっているため取り消せません。仕訳を反対仕訳で戻してから取り消してください");
    }
    // REQ-030 手順3b: 単体支払の紐づけの仕訳(仮払金の振替)を作った後は、紐づけを解除できない
    if (
      disbursement.cashDisbursementId &&
      (await isJournalSourcePosted(createDb(c.env.DB), "cash_disbursement_link", disbursement.id))
    ) {
      throw new BadRequestError("この紐づけは既に仕訳(仮払金の振替)になっているため解除できません");
    }

    if (await isPaymentDisbursementWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)) {
      const workflowTx = recordWritesForBatch(this.repo);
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
    const reconciledAmount = Math.max((await this.repo.sumReconciledAmount(paymentHeaderId)) - disbursement.amount, 0);
    const reconciliationStatus =
      reconciledAmount >= header.totalAmount
        ? "RECONCILED"
        : reconciledAmount > 0
          ? "PARTIALLY_RECONCILED"
          : "UNRECONCILED";
    const tx = recordWritesForBatch(this.repo);
    await tx.repo.deleteDisbursement(disbursement.id);
    if (disbursement.cashDisbursementId) {
      await tx.include(new CashDisbursementsRepository(c.env.DB)).revertLinked(disbursement.cashDisbursementId, opId);
    }
    await tx.repo.updateHeader(paymentHeaderId, { reconciledAmount, reconciliationStatus, updatedBy: opId, updatedAt: new Date() });
    await tx.commit();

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
