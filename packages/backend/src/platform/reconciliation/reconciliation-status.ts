/**
 * REQ-030 手順4a: 消込の状態。消込額(入金+差額−返金)が合計と等しくなった時に消込済みにする。
 * 合計がマイナスの請求(返品・値引だけを束ねた請求など)は、返金で消込額が合計まで下がった時に消込済みになる
 * (以前は「消込額 ≥ 合計」で決めていたため、合計がマイナスの請求は0円の記録だけで消込済みになった)
 */
export type ReconciliationStatus = "UNRECONCILED" | "PARTIALLY_RECONCILED" | "RECONCILED";

export function reconciliationStatusOf(reconciledAmount: number, totalAmount: number): ReconciliationStatus {
  if (totalAmount >= 0) {
    if (reconciledAmount >= totalAmount) return "RECONCILED";
    return reconciledAmount > 0 ? "PARTIALLY_RECONCILED" : "UNRECONCILED";
  }
  if (reconciledAmount <= totalAmount) return "RECONCILED";
  return reconciledAmount < 0 ? "PARTIALLY_RECONCILED" : "UNRECONCILED";
}
