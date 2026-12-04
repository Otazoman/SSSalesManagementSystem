import * as v from "valibot";

// 仕訳バッチの訂正(POST /api/admin/journal-batches/:id/correct)の応答の定義。
// 成功時は { success: true, message } に、起票された反対仕訳・訂正仕訳のバッチIDを加えた形。
export const correctJournalBatchResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  reversalBatchId: v.string(),
  correctionBatchId: v.string(),
});

export type CorrectJournalBatchResponse = v.InferOutput<typeof correctJournalBatchResponseSchema>;

// ---- 一覧・詳細の応答 ----
// 日時は JSON では ISO 文字列で届く(DB の Date をそのまま JSON にしたもの)

// 仕訳バッチ1件(DB_JOURNAL の journal_batches 行)
export const journalBatchRecordSchema = v.object({
  id: v.string(),
  entryDate: v.string(),
  description: v.string(),
  sourceType: v.string(),
  sourceRefId: v.string(),
  eventType: v.string(),
  totalDebitAmount: v.number(),
  totalCreditAmount: v.number(),
  reversalOfBatchId: v.nullable(v.string()),
  correctionOfBatchId: v.nullable(v.string()),
  projectId: v.nullable(v.string()),
  projectName: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  postedById: v.string(),
  postedAt: v.string(),
});

// 仕訳明細1行(DB_JOURNAL の journal_lines 行)
export const journalLineRecordSchema = v.object({
  id: v.string(),
  batchId: v.string(),
  lineNo: v.number(),
  side: v.picklist(["DEBIT", "CREDIT"]),
  accountCode: v.string(),
  accountName: v.string(),
  externalMappingCode: v.nullable(v.string()),
  amount: v.number(),
  taxCategoryCode: v.nullable(v.string()),
  taxRate: v.nullable(v.number()),
  itemId: v.nullable(v.string()),
  itemName: v.nullable(v.string()),
  sourceRefItemId: v.nullable(v.string()),
  memo: v.nullable(v.string()),
});

// 借方と貸方の組(platform/journal/pair-journal-lines.ts)
const journalPairSchema = v.object({
  amount: v.number(),
  debit: v.nullable(journalLineRecordSchema),
  credit: v.nullable(journalLineRecordSchema),
});

const journalBatchTypeSchema = v.picklist(["ORIGINAL", "REVERSAL", "CORRECTION"]);

// 一覧の1件: バッチ + 種別(元・取消・訂正) + 借方貸方の組
const journalBatchListItemSchema = v.object({
  ...journalBatchRecordSchema.entries,
  type: journalBatchTypeSchema,
  pairs: v.array(journalPairSchema),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧(GET /api/admin/journal-batches): {data, pagination}
export const journalBatchListResponseSchema = v.object({
  data: v.array(journalBatchListItemSchema),
  pagination: paginationMetaSchema,
});

// 詳細(GET /api/admin/journal-batches/:id): バッチ + 明細 + 同一系列の連鎖
export const journalBatchDetailResponseSchema = v.object({
  ...journalBatchListItemSchema.entries,
  lines: v.array(journalLineRecordSchema),
  chain: v.array(
    v.object({
      ...journalBatchListItemSchema.entries,
      lines: v.array(journalLineRecordSchema),
    }),
  ),
});

export type JournalBatchRecord = v.InferInput<typeof journalBatchRecordSchema>;
export type JournalLineRecord = v.InferInput<typeof journalLineRecordSchema>;
