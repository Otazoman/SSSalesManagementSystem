/**
 * 消込額の計算(販売の入金消込・購買の支払消込で同じ計算)。
 * 承認済み(・承認申請中の分は remaining から引く)の消込額の集計は、各機能の repository が読む。
 * ここには、読んだ値から未消込額・分ける額・記録後・取消後の消込額を求める計算だけを置く。
 */

// 未消込額 = 合計 − 消込済み(承認済み+差額−返金) − 承認申請中。マイナスにはしない
export function remainingUnreconciledAmount(totalAmount: number, reconciledAmount: number, pendingAmount: number): number {
  return Math.max(totalAmount - reconciledAmount - pendingAmount, 0);
}

// 入金(支払)額のうち、未消込額までを消込に、超えた分を超過(単体入金・単体支払として別に登録する分)に分ける
export function splitByRemaining(amount: number, remaining: number): { reconcileAmount: number; excessAmount: number } {
  const reconcileAmount = Math.min(amount, remaining);
  return { reconcileAmount, excessAmount: amount - reconcileAmount };
}

// 記録後の消込額 = 現在の消込額 + 消込に入れた額 + 差額
export function reconciledAmountAfterRecord(currentReconciled: number, reconcileAmount: number, adjustmentAmount: number): number {
  return currentReconciled + reconcileAmount + adjustmentAmount;
}

// 取消後の消込額 = 取り消す前の消込額(承認済みの集計) − 取り消す入金(支払)額 − 差額。0 では切らない(合計がマイナスの請求・支払もあるため)
export function reconciledAmountAfterCancel(sumReconciled: number, amount: number, adjustmentAmount: number): number {
  return sumReconciled - amount - adjustmentAmount;
}
