import { RECONCILIATION_COUNTED_STATUSES } from "../../workflow-engine/reconciliation-statuses";
import { BadRequestError } from "../http/http-error";
import { isJournalSourcePosted, type JournalSourceKind } from "../journal/journal-sources";
import type { AppDb } from "../db/create-db";

/**
 * 返金(返金の登録・削除)の計算と入力チェック。販売の得意先への返金と、購買の仕入先からの返金で同じ判定。
 * 元の伝票の消込額・返金済みの額は、各機能の repository が読む。
 */

export function parseRefundDate(refundDate: string): Date {
  const parsed = new Date(refundDate);
  if (Number.isNaN(parsed.getTime())) throw new BadRequestError("返金日が不正です");
  return parsed;
}

// 差額(振込手数料など)のうち、消込に数えている分の合計(前受・前払の返せる額からは外す)
export function sumCountedAdjustmentAmount(
  payments: ReadonlyArray<{ approvalStatus: string; adjustmentAmount: number | null }>,
): number {
  return payments
    .filter((r) => RECONCILIATION_COUNTED_STATUSES.includes(r.approvalStatus as (typeof RECONCILIATION_COUNTED_STATUSES)[number]))
    .reduce((total, r) => total + (r.adjustmentAmount ?? 0), 0);
}

// 受け取りすぎ(払いすぎ)の返金: 返せる額 = (消込額 − 合計) − 承認申請中の返金。合計がマイナスの請求・支払が対象
export function refundableOfOverpayment(reconciledAmount: number, totalAmount: number, pendingRefundAmount: number): number {
  return reconciledAmount - totalAmount - pendingRefundAmount;
}

// 前受・前払の返金: 返せる額 = 消込額 − 差額(消込に数えた分) − 承認申請中の返金
export function refundableOfAdvance(reconciledAmount: number, countedAdjustmentAmount: number, pendingRefundAmount: number): number {
  return reconciledAmount - countedAdjustmentAmount - pendingRefundAmount;
}

// 返せる残りを超えていないかの確認
export function assertRefundWithinRefundable(params: { label: string; amount: number; refundable: number }): void {
  const { label, amount, refundable } = params;
  if (refundable <= 0) throw new BadRequestError(`${label}には返金できる残りがありません`);
  if (amount > refundable) {
    throw new BadRequestError(`返金額(¥${amount.toLocaleString()})が、${label}の返金できる残り(¥${refundable.toLocaleString()})を超えています`);
  }
}

// 返金の削除: 承認申請中は削除できない。既に仕訳にした返金も削除できない
export async function assertRefundRemovable(params: {
  db: AppDb;
  refundId: string;
  approvalStatus: string;
  journalKind: JournalSourceKind;
}): Promise<void> {
  const { db, refundId, approvalStatus, journalKind } = params;
  if (approvalStatus === "PENDING") {
    throw new BadRequestError("承認申請中の返金は削除できません(申請を取り下げてから削除してください)");
  }
  if (await isJournalSourcePosted(db, journalKind, refundId)) {
    throw new BadRequestError("この返金は既に仕訳になっているため削除できません。仕訳を反対仕訳で戻してから削除してください");
  }
}
