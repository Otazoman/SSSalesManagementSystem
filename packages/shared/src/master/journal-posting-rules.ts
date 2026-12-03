import * as v from "valibot";

// 仕訳ルールマスタ(会計事象ごとの勘定科目設定)の入力チェック・応答の定義

// journal-schema.tsのjournal_batches.eventTypeと対応する会計事象(固定。行の増減はしない)。
// 前払・仕入計上・前受・売上計上に加え、V-4で入金(入金消込)・支払(支払消込)を追加した
export const JOURNAL_EVENT_TYPES = [
  "PREPAYMENT",
  "PURCHASE",
  "ADVANCE_RECEIPT",
  "SALES",
  "RECEIPT",
  "DISBURSEMENT",
  // REQ-030 手順3: 単体入金(現金預金 / 仮受金)と、単体入金を請求へ紐づけた時の振替(仮受金 / 売掛金)
  "TEMPORARY_RECEIPT",
  "TEMPORARY_RECEIPT_CLEARING",
  // REQ-030 手順3b: 単体支払(仮払金 / 現金預金)と、単体支払を支払へ紐づけた時の振替(買掛金 / 仮払金)
  "TEMPORARY_PAYMENT",
  "TEMPORARY_PAYMENT_CLEARING",
  // REQ-030 手順4a: 入金の差額(理由ごとの勘定 / 売掛金)と、返金(得意先へ)
  "RECEIPT_ADJUSTMENT",
  "REFUND_TO_CUSTOMER",
  // REQ-030 手順4b: 支払の差額(買掛金 / 理由ごとの勘定)と、返金(仕入先から)
  "DISBURSEMENT_ADJUSTMENT",
  "REFUND_FROM_SUPPLIER",
] as const;
export type JournalEventType = (typeof JOURNAL_EVENT_TYPES)[number];

export const JournalEventTypeSchema = v.picklist(JOURNAL_EVENT_TYPES);

// 更新用ボディ。eventType自体はURLパラメータで指定するためここには含めない。
// 空文字/未指定はサービス層でnull(未設定)へ正規化する(purchase-order.schema.tsのoptionalStringと同じ方針)
const optionalAccountCode = v.optional(v.nullable(v.string()));

// V-5: 仕訳パターン(組ごとの借方・貸方の科目)。組の種類は platform/journal/posting-patterns.ts で固定
export const JournalPostingPatternInputSchema = v.object({
  documentType: v.pipe(v.string(), v.minLength(1)),
  lineKind: v.picklist(["BODY", "TAX", "ADVANCE"]),
  debitFromItem: v.optional(v.boolean(), false),
  debitAccountCode: optionalAccountCode,
  creditFromItem: v.optional(v.boolean(), false),
  creditAccountCode: optionalAccountCode,
  // REQ-030 手順4a: 税込の金額から消費税を分ける組(入金の差額の本体)の税の区分
  taxCategoryCode: v.optional(v.nullable(v.string())),
});

export const UpdateJournalPostingRuleSchema = v.object({
  variableAccountPriority: v.optional(
    v.picklist(["ITEM_MASTER_FIRST", "HEADER_FIRST"]),
    "ITEM_MASTER_FIRST",
  ),
  // 以下の役割別の科目は、V-5より前の設定方法。patterns を省略した場合だけ、ここから組を組み立てる
  variableAccountFallbackCode: optionalAccountCode,
  prepaidAccountCode: optionalAccountCode,
  advanceReceivedAccountCode: optionalAccountCode,
  cashAccountCode: optionalAccountCode,
  payableAccountCode: optionalAccountCode,
  receivableAccountCode: optionalAccountCode,
  taxAccountCode: optionalAccountCode,
  enabled: v.optional(v.boolean(), false),
  memo: v.optional(v.nullable(v.string())),
  // V-5: 組ごとの借方・貸方の科目。指定した組だけ上書きし、指定しない組は役割別の科目から組み立てる
  patterns: v.optional(v.array(JournalPostingPatternInputSchema)),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 組1つ分(応答の patterns の要素)。taxCategoryCode は本体の組だけが持つため省略されることがある
export const journalPostingPatternRecordSchema = v.object({
  documentType: v.string(),
  lineKind: v.picklist(["BODY", "TAX", "ADVANCE"]),
  debitFromItem: v.boolean(),
  debitAccountCode: v.nullable(v.string()),
  creditFromItem: v.boolean(),
  creditAccountCode: v.nullable(v.string()),
  taxCategoryCode: v.optional(v.nullable(v.string())),
});

// 会計事象1件(GET /api/journal-posting-rules の要素)。未設定の事象も同じ形で返す(科目はすべて null)
export const journalPostingRuleRecordSchema = v.object({
  eventType: v.picklist(JOURNAL_EVENT_TYPES),
  variableAccountPriority: v.picklist(["ITEM_MASTER_FIRST", "HEADER_FIRST"]),
  variableAccountFallbackCode: v.nullable(v.string()),
  prepaidAccountCode: v.nullable(v.string()),
  advanceReceivedAccountCode: v.nullable(v.string()),
  cashAccountCode: v.nullable(v.string()),
  payableAccountCode: v.nullable(v.string()),
  receivableAccountCode: v.nullable(v.string()),
  taxAccountCode: v.nullable(v.string()),
  enabled: v.boolean(),
  memo: v.nullable(v.string()),
  updatedBy: v.nullable(v.string()),
  updatedAt: v.nullable(jsonDateTime),
  patterns: v.array(journalPostingPatternRecordSchema),
});

// 一覧(GET /api/journal-posting-rules): 配列(固定の会計事象の全件)
export const journalPostingRuleListResponseSchema = v.array(journalPostingRuleRecordSchema);

export type JournalPostingPatternInput = v.InferOutput<typeof JournalPostingPatternInputSchema>;
export type UpdateJournalPostingRuleInput = v.InferOutput<typeof UpdateJournalPostingRuleSchema>;
/** JSON で受け取る会計事象1件(frontend が使う型) */
export type JournalPostingRuleRecord = v.InferInput<typeof journalPostingRuleRecordSchema>;
/** JSON で受け取る組1つ分(frontend が使う型) */
export type JournalPostingPatternRecord = v.InferInput<typeof journalPostingPatternRecordSchema>;
