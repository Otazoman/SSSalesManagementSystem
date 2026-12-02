import { postJournalBatch, type PostJournalBatchInput, type PostJournalBatchResult } from "./post-journal-batch";
import { buildTaxIncludedJournalLines, buildTwoLineJournalLines, resolveProjectName, type TwoLineEventType } from "./build-journal-lines";
import { getTaxRoundingMode } from "../tax/get-tax-rounding-mode";
import { JOURNAL_SOURCE_DEFINITIONS, type JournalSourceKind } from "./journal-source-kinds";
import { findSourceForPosting } from "./journal-source-find";

// 伝票を選んで仕訳を作る機能(V-4)の、伝票種別ごとの「未転記の一覧」と「1件を仕訳にする」処理。
// 仕訳になっているかは、主DBのjournal_posting_events(元伝票の種別+ID+会計事象)の有無で判定する
// (転記に失敗したFAILEDの行も「起票済み」として扱い、再転記は従来の「再転記」操作で行う)。
//
// 6種の会計事象(前払・前受・売上・仕入・入金・支払)を、次の伝票から作る:
//   前払=発注(支払済み) / 前受=受注(前受済み)・単体入金 / 売上=売上 / 仕入=仕入 / 入金=入金消込 / 支払=支払消込
// 借方1行・貸方1行の種別はこのファイルで完結する。売上・仕入(品目連動・複数明細)は、明細を集める処理が
// 各業務のサービスにあるため、一覧だけをここで持ち、仕訳の作成はroutes/admin/journal-sources/document-posting.tsが行う。
//
// このファイルは入口。種別・一覧・調べ・判定は journal-source-*.ts に分け、外からはここの名前で使う(import先は変えない)。

export {
  JOURNAL_SOURCE_KINDS,
  JOURNAL_SOURCE_DEFINITIONS,
  SALES_DOCUMENT_LABEL,
  PURCHASE_DOCUMENT_LABEL,
  type JournalSourceKind,
  type JournalSourceCandidate,
  type ListJournalSourcesQuery,
} from "./journal-source-kinds";
export { isJournalSourcePosted } from "./journal-source-posted";
export { listUnpostedJournalSources } from "./journal-source-list";

export type PostJournalSourceResult =
  | { ok: true; result: PostJournalBatchResult }
  | { ok: false; status: 400 | 404; message: string };

// 仕訳にする前の内容(保存はしない)。仕訳の確認(プレビュー)と作成の両方で使う
export type JournalDraft = Omit<PostJournalBatchInput, "db" | "dbJournal" | "performedById">;

export type PrepareJournalSourceResult =
  | { ok: true; draft: JournalDraft }
  | { ok: false; status: 400 | 404; message: string };

// 選んだ1件の伝票(借方1行・貸方1行の種別)の仕訳の内容を組み立てる
export async function prepareJournalFromSource(input: {
  db: D1Database;
  kind: JournalSourceKind;
  sourceRefId: string;
  // REQ-030 手順4a: 入金の差額の消費税の端数処理に使う(省略時は切り捨て)
  companySettings?: KVNamespace;
}): Promise<PrepareJournalSourceResult> {
  if (input.kind === "sales_invoice" || input.kind === "purchase_recognition") {
    // 品目連動(明細が複数)の仕訳は、明細を集める業務のサービスを使うroutes層で作る
    throw new Error(`${input.kind}の仕訳はdocument-posting.tsで作成します`);
  }
  const candidates = await findSourceForPosting(input.db, input.kind, input.sourceRefId);
  if (!candidates) return { ok: false, status: 404, message: "対象の伝票が見つかりません" };
  if (candidates.amount <= 0) return { ok: false, status: 400, message: "金額が0円以下のため仕訳にできません" };
  if (candidates.excludedReason) return { ok: false, status: 400, message: candidates.excludedReason };

  const def = JOURNAL_SOURCE_DEFINITIONS[input.kind];
  // ここに来るのは借方1行・貸方1行の種別だけ(売上・仕入は上で除外済み)。入金の差額は税込から消費税を分ける
  const built =
    input.kind === "payment_receipt_adjustment" || input.kind === "payment_disbursement_adjustment"
      ? await buildTaxIncludedJournalLines(
          input.db,
          input.kind === "payment_receipt_adjustment" ? "RECEIPT_ADJUSTMENT" : "DISBURSEMENT_ADJUSTMENT",
          candidates.documentType ?? "OTHER",
          candidates.amount,
          input.companySettings ? await getTaxRoundingMode(input.companySettings) : "floor",
        )
      : await buildTwoLineJournalLines(
          input.db,
          def.eventType as TwoLineEventType,
          candidates.amount,
          candidates.documentType ?? "DEFAULT",
        );
  if (!built.ok) return { ok: false, status: 400, message: built.reason };

  return {
    ok: true,
    draft: {
      sourceType: def.sourceType,
      sourceRefId: input.sourceRefId,
      eventType: def.eventType,
      entryDate: candidates.date,
      description: candidates.description,
      lines: built.lines,
      projectId: candidates.projectId ?? null,
      projectName: await resolveProjectName(input.db, candidates.projectId),
    },
  };
}

// 選んだ1件の伝票を仕訳にする(1リクエスト=1件。無料プランのD1のクエリ数に収めるため、複数選択はフロントが順に呼ぶ)
export async function postJournalFromSource(input: {
  db: D1Database;
  dbJournal: D1Database;
  kind: JournalSourceKind;
  sourceRefId: string;
  performedById: string;
  companySettings?: KVNamespace;
}): Promise<PostJournalSourceResult> {
  const prepared = await prepareJournalFromSource(input);
  if (!prepared.ok) return prepared;
  const result = await postJournalBatch({
    ...prepared.draft,
    db: input.db,
    dbJournal: input.dbJournal,
    performedById: input.performedById,
  });
  return { ok: true, result };
}
