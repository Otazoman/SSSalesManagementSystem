import { QUOTE_LOST_STATUS, quoteLostMessage } from "../quotes/quote-lost.service";

/**
 * BUG-148・BUG-155: 見積から受注を作れるかの判定。受注にできない時の文言を返し、受注にできる時は null。
 * 見積が見つからない時(status が undefined)は止めない(従来どおり)。画面の作成と CSV の取込で同じ文言を使う。
 */
export function quoteNotOrderableMessage(quoteId: string, status: string | undefined): string | null {
  if (status === undefined) return null;
  if (status === QUOTE_LOST_STATUS) return quoteLostMessage("受注にすることは");
  if (status !== "APPROVED") return `承認済みではない見積[${quoteId}]からは受注を作れません`;
  return null;
}
