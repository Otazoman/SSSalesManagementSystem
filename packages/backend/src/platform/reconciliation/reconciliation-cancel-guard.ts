import { BadRequestError } from "../http/http-error";

/**
 * REQ-030 手順2: 入金消込(支払消込)の取消を始められるかの状態の確認。販売と購買で同じ順番・同じ判定。
 * - 単体入金(単体支払)の紐づけで作った消込は、紐づけの解除から呼ぶ時(viaLinkedDocument)以外は取り消せない
 * - 承認申請中は取り消せない(申請を取り下げてから)
 * - 既に取消を申請中なら、もう一度は申請しない
 * 仕訳の確認・差し戻し済みの消込の扱いは、それぞれの機能に残す(仕訳の種類が違うため)。
 */
export function assertReconciliationCancellable(params: {
  noun: "入金" | "支払消込";
  linkedDocumentLabel: "単体入金" | "単体支払";
  linkedDocumentId: string | null;
  approvalStatus: string;
  viaLinkedDocument: boolean;
}): void {
  const { noun, linkedDocumentLabel, linkedDocumentId, approvalStatus, viaLinkedDocument } = params;
  if (linkedDocumentId && !viaLinkedDocument) {
    throw new BadRequestError(
      `この${noun}は${linkedDocumentLabel}[${linkedDocumentId}]の紐づけで作られています。${linkedDocumentLabel}の一覧で紐づけを解除してください`,
    );
  }
  if (approvalStatus === "PENDING") {
    throw new BadRequestError(`承認申請中の${noun}は取り消せません。${noun}の申請を取り下げてください`);
  }
  if (approvalStatus === "PENDING_DELETION") {
    throw new BadRequestError(`この${noun}は既に取消を申請中です`);
  }
}
