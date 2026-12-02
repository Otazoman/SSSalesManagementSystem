import type { JournalSourceForPosting, JournalSourceKind } from "./journal-source-kinds";
import { findSourceOrdersPayments } from "./journal-source-find-orders-payments";
import { findSourceRefundsCash } from "./journal-source-find-refunds-cash";

// 仕訳にする1件の伝票を調べる。種別ごとの処理は、伝票の種別の組ごとのファイルで行う
export async function findSourceForPosting(
  db: D1Database,
  kind: JournalSourceKind,
  id: string,
): Promise<JournalSourceForPosting> {
  if (
    kind === "purchase_order" ||
    kind === "sales_order" ||
    kind === "payment_receipt" ||
    kind === "payment_disbursement" ||
    kind === "payment_receipt_adjustment" ||
    kind === "payment_disbursement_adjustment"
  ) {
    return findSourceOrdersPayments(db, kind, id);
  }
  return findSourceRefundsCash(db, kind, id);
}
