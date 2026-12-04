import * as v from "valibot";

// 仕訳CSV出力フォーマット設定(journal-export-format)の応答の定義(backend の応答・frontend の型が同じ定義を使う)
// 列キーは backend の JOURNAL_EXPORT_COLUMN_KEYS と同じ並び(保存・読み込みの検証は backend 側)

const journalExportColumnKeys = [
  "batchId", "entryDate", "description", "classification", "sourceType", "sourceRefId", "eventType", "side",
  "accountCode", "accountName", "externalMappingCode", "amount", "taxCategoryCode", "taxRate", "itemId", "itemName",
  "sourceRefItemId", "projectId", "projectName", "department", "lineMemo", "batchMemo", "postedById", "postedAt",
  "originalBatchId", "baseSourceRefId",
  "debitAccountCode", "debitAccountName", "debitExternalMappingCode", "debitAmount", "debitTaxCategoryCode", "debitTaxRate",
  "creditAccountCode", "creditAccountName", "creditExternalMappingCode", "creditAmount", "creditTaxCategoryCode", "creditTaxRate",
] as const;

/** GET / の応答(保存済み・未設定時の既定値とも同じ形) */
export const journalExportFormatResponseSchema = v.object({
  columns: v.array(
    v.object({
      key: v.picklist(journalExportColumnKeys),
      label: v.string(),
      enabled: v.boolean(),
    }),
  ),
  delimiter: v.picklist([",", "\t", ";"]),
  dateFormat: v.picklist(["YYYY-MM-DD", "YYYY/MM/DD", "MM/DD/YYYY"]),
  includeHeaderRow: v.boolean(),
  layout: v.picklist(["LINE", "PAIR"]),
});
