import type { JournalSourceCandidate, JournalSourceKind, ListJournalSourcesQuery } from "./journal-source-kinds";
import { listUnpostedDocumentSources } from "./journal-source-list-documents";
import { listUnpostedPaymentSources } from "./journal-source-list-payments";
import { listUnpostedRefundAndCashSources } from "./journal-source-list-refunds-cash";

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

// 伝票を選んで仕訳にする画面の「未転記の一覧」。種別ごとの処理は、伝票の種別の組ごとのファイルで行う
export async function listUnpostedJournalSources(
  db: D1Database,
  kind: JournalSourceKind,
  query: ListJournalSourcesQuery,
): Promise<JournalSourceCandidate[]> {
  const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  if (kind === "purchase_order" || kind === "sales_order" || kind === "sales_invoice" || kind === "purchase_recognition") {
    return listUnpostedDocumentSources(db, kind, query, limit);
  }
  if (
    kind === "payment_receipt" ||
    kind === "payment_disbursement" ||
    kind === "cash_receipt_link" ||
    kind === "payment_receipt_adjustment" ||
    kind === "payment_disbursement_adjustment"
  ) {
    return listUnpostedPaymentSources(db, kind, query, limit);
  }
  return listUnpostedRefundAndCashSources(db, kind, query, limit);
}
