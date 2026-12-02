// ==========================================
// schema-biz-accounting-settings.ts: 会計(仕訳の記録)とメールの様式の業務テーブル
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { accounts } from "./schema-core";

// ==========================================
// 5. 会計・外部連携系
// ==========================================

// 仕訳転記の起票イベント(outbox)。
// 仕訳本体は別DB(DB_JOURNAL、src/db/journal-schema.ts)にあり、D1はDB跨ぎの
// トランザクションを張れない。そのため「伝票を前払済にする」「検収を確定する」等の
// 更新と同一トランザクションで、このテーブルへ起票イベントを1行書く(ここは同じDBなので原子的)。
// そのうえで同じリクエスト内でDB_JOURNALへ転記し、成功したらPOSTEDへ更新する。
// ユーザー確認済み: 転記はバッチ(Cron等の自動処理)にはしない。転記に失敗した行はFAILEDのまま残し、
// 人が明示的に「再転記」操作を行った時(=そのユーザー操作というアクション)にのみ再試行する。
// これにより「伝票だけ進んで仕訳が欠落する」状態が原理的に発生せず、かつ自動再試行の
// 意図しないタイミングでの実行(二重計上・過去会計期間への誤転記等)も起きない
export const journalPostingEvents = sqliteTable(
  "journal_posting_events",
  {
    id: text("id").primaryKey(), // UUID
    // journal_batchesと同じ3つ組。転記先バッチの冪等キーでもある
    sourceType: text("source_type").notNull(),
    sourceRefId: text("source_ref_id").notNull(),
    eventType: text("event_type").notNull(),
    // 転記に必要な情報(計上日・摘要・借貸明細)の確定スナップショットをJSONで保持する。
    // 再試行時に元伝票を読み直すと、その間の伝票変更が過去の会計事象に混入するため、
    // 起票時点の内容をここに固定する
    payload: text("payload").notNull(),
    // 'PENDING' | 'PROCESSING' | 'POSTED' | 'FAILED'
    status: text("status").notNull().default("PENDING"),
    postedBatchId: text("posted_batch_id"), // 転記先(DB_JOURNAL)のjournal_batches.id
    // 人が「再転記」操作を行った回数(自動リトライは無いため、スケジューラ用の次回試行時刻は持たない)
    retryCount: integer("retry_count").notNull().default(0),
    errorMessage: text("error_message"),
    requestedById: text("requested_by_id").notNull(), // employeeNumber
    requestedAt: integer("requested_at", { mode: "timestamp" }).notNull(),
    postedAt: integer("posted_at", { mode: "timestamp" }),
  },
  (table) => [
    // 同じ会計事象の起票イベントを重複して作らない(二重転記の第一の防波堤。
    // DB_JOURNAL側のjournal_batches_source_uniqueが第二の防波堤になる)
    uniqueIndex("journal_posting_events_source_unique").on(
      table.sourceType,
      table.sourceRefId,
      table.eventType,
    ),
    // 「未転記(FAILED)一覧」画面での抽出用(人が手動で再転記対象を探す)
    index("journal_posting_events_status_idx").on(table.status),
  ],
);

// 旧・単一借方/単一貸方の1行型仕訳テーブル。参照するルートは存在せず未使用。
// 消費税を分けた多行仕訳(借方: 仕入 + 仮払消費税 / 貸方: 買掛金)が表現できないため、
// 複式構造(journal_batches + journal_lines、DB_JOURNAL側)へ置き換えた。
// 既存migrationを壊さないよう定義自体は残すが、新規の書き込みは行わない
export const journalEntries = sqliteTable("journal_entries", {
  id: text("id").primaryKey(),
  entryDate: integer("entry_date", { mode: "timestamp" }).notNull(),
  debitAccountCode: text("debit_account_code")
    .notNull()
    .references(() => accounts.code),
  debitAmount: integer("debit_amount").notNull(),
  creditAccountCode: text("credit_account_code")
    .notNull()
    .references(() => accounts.code),
  creditAmount: integer("credit_amount").notNull(),
  description: text("description").notNull(),
  sourceRefId: text("source_ref_id"),
  memo: text("memo"),
  createdBy: text("created_by").notNull(), // Item1: employeeNumberを保存(FK制約は意図的に外している)
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const mailTemplateSettings = sqliteTable("mail_template_settings", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  smtpFrom: text("smtp_from"),
  ccAddress: text("cc_address"),
  bccAddress: text("bcc_address"),
  subjectTemplate: text("subject_template").notNull(),
  bodyTemplate: text("body_template").notNull(),
  reportTemplatePath: text("report_template_path"),
  // Item4-a: xlsx→layout.jsonコンパイル状態(Cron+outboxで非同期処理、CPU制限が理由でリクエスト内では実行しない)
  reportLayoutPath: text("report_layout_path"),
  reportLayoutStatus: text("report_layout_status", {
    enum: ["PENDING", "READY", "FAILED"],
  }),
  reportLayoutError: text("report_layout_error"),
  // 追加要望L-3-b/c: 帳票PDFのファイル名プレフィックス(「プレフィックス_伝票番号.pdf」)。nullは既定の日本語名
  fileNamePrefix: text("file_name_prefix"),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  updatedBy: text("updated_by"),
});
