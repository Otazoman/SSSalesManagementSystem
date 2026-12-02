
// 仕訳の摘要・返金や差額の組の区分・承認の文言。一覧と仕訳の作成の両方で使う
export function cashReceiptLinkDescription(partnerName: string, cashReceiptId: string | null, billingHeaderId: string) {
  return `仮受の振替 ${partnerName} 単体入金[${cashReceiptId ?? ""}] → 請求[${billingHeaderId}]`;
}

export const ADJUSTMENT_REASON_LABEL: Record<string, string> = { FEE: "振込手数料", DISCOUNT: "値引", OTHER: "その他" };

export function adjustmentDescription(partnerName: string, reason: string | null, billingHeaderId: string) {
  return `入金の差額(${ADJUSTMENT_REASON_LABEL[reason ?? "OTHER"] ?? reason}) ${partnerName} 請求[${billingHeaderId}]`;
}

// 返金の元の伝票 → 仕訳ルールの組の区分(単体入金・単体支払=仮受金・仮払金、請求=売掛金、支払=買掛金)
// REQ-030 手順6: 前受請求・前払の支払の入金・支払・紐づけは、組の区分 ADVANCE(前受金 / 前渡金)で仕訳する
export function advanceDocumentType(type: string | null | undefined): string {
  return type === "ADVANCE" ? "ADVANCE" : "DEFAULT";
}

// REQ-030 手順6: 前受請求・前払の支払の差額は ADVANCE_理由 の組(前受金 / 前渡金の側で計上する)
export function adjustmentDocumentType(type: string | null | undefined, reason: string | null | undefined): string {
  const base = reason ?? "OTHER";
  return type === "ADVANCE" ? `ADVANCE_${base}` : base;
}

export function refundDocumentType(sourceType: string): string {
  if (sourceType === "CASH_RECEIPT" || sourceType === "CASH_DISBURSEMENT") return "TEMPORARY";
  return sourceType === "PAYMENT" ? "PAYABLE" : "RECEIVABLE";
}

export const REFUND_SOURCE_LABEL: Record<string, string> = {
  CASH_RECEIPT: "単体入金",
  BILLING: "請求",
  CASH_DISBURSEMENT: "単体支払",
  PAYMENT: "支払",
};

export function refundDescription(partnerName: string, sourceType: string, sourceId: string) {
  return `返金 ${partnerName} ${REFUND_SOURCE_LABEL[sourceType] ?? sourceType}[${sourceId}]`;
}

export function disbursementAdjustmentDescription(partnerName: string, reason: string | null, paymentHeaderId: string) {
  return `支払の差額(${ADJUSTMENT_REASON_LABEL[reason ?? "OTHER"] ?? reason}) ${partnerName} 支払[${paymentHeaderId}]`;
}

export function cashDisbursementLinkDescription(partnerName: string, cashDisbursementId: string | null, paymentHeaderId: string) {
  return `仮払の振替 ${partnerName} 単体支払[${cashDisbursementId ?? ""}] → 支払[${paymentHeaderId}]`;
}

// REQ-018: 承認されていない入金・支払は仕訳にしない
export function notApprovedReason(approvalStatus: string, label: string): string | undefined {
  if (approvalStatus === "APPROVED") return undefined;
  return approvalStatus === "PENDING"
    ? `この${label}は承認申請中のため仕訳にできません(承認されると仕訳にできます)`
    : `この${label}は差し戻されたため仕訳にできません`;
}
