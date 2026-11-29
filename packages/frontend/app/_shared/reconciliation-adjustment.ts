// REQ-030 手順4a・4b: 入金・支払の不足を消込に含めた差額の理由(振込手数料・値引・その他)
export type AdjustmentReason = "FEE" | "DISCOUNT" | "OTHER";

export const ADJUSTMENT_REASON_LABELS: Record<AdjustmentReason, string> = {
  FEE: "振込手数料",
  DISCOUNT: "値引",
  OTHER: "その他",
};
