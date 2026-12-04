import * as v from "valibot";

// 伝票を選んで仕訳にする(journal-sources)の応答の定義(backend の応答・frontend の型が同じ定義を使う)
// 日時は JSON では ISO 文字列になる(Date → string)

/** 仕訳の明細1行(backend の JournalLineInput と同じ形。任意項目は省略・null のどちらもありうる) */
const journalLineResponseSchema = v.object({
  side: v.picklist(["DEBIT", "CREDIT"]),
  accountCode: v.string(),
  accountName: v.string(),
  externalMappingCode: v.optional(v.nullable(v.string())),
  amount: v.number(),
  taxCategoryCode: v.optional(v.nullable(v.string())),
  taxRate: v.optional(v.nullable(v.number())),
  itemId: v.optional(v.nullable(v.string())),
  itemName: v.optional(v.nullable(v.string())),
  sourceRefItemId: v.optional(v.nullable(v.string())),
  memo: v.optional(v.nullable(v.string())),
});

/** 未転記の伝票1件(GET /) */
export const journalSourceCandidateSchema = v.object({
  kind: v.string(),
  sourceRefId: v.string(),
  eventType: v.string(),
  date: v.string(),
  partnerId: v.nullable(v.string()),
  partnerName: v.nullable(v.string()),
  amount: v.number(),
  description: v.string(),
  documentType: v.optional(v.string()),
  kindLabel: v.string(),
});

/** GET / の応答(未転記の伝票の配列) */
export const journalSourceListResponseSchema = v.array(journalSourceCandidateSchema);

/** POST /preview の応答(保存しない。借方・貸方の組) */
export const journalSourcePreviewResponseSchema = v.object({
  description: v.string(),
  entryDate: v.string(),
  pairs: v.array(
    v.object({
      amount: v.number(),
      debit: v.nullable(journalLineResponseSchema),
      credit: v.nullable(journalLineResponseSchema),
    }),
  ),
});

/**
 * POST /post の応答。失敗・既に仕訳済みも HTTP 200 で返る(success で区別する)。
 * 2xx の応答を検査するため、3つのどれかに合う必要がある
 */
export const journalSourcePostResponseSchema = v.union([
  v.object({
    success: v.literal(false),
    status: v.literal("FAILED"),
    message: v.string(),
  }),
  v.object({
    success: v.literal(true),
    status: v.literal("ALREADY_POSTED"),
    message: v.string(),
  }),
  v.object({
    success: v.literal(true),
    status: v.literal("POSTED"),
    batchId: v.string(),
    message: v.string(),
  }),
]);
