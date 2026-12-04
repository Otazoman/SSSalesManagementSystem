import type { ExtractColumn, ExtractDocumentType } from "shared/analytics/extract";

// 伝票データの抽出の列(見出しの日本語名と、列のキー)。1行 = 明細1行(ヘッダーの項目 + 明細の項目)。
// 明細の無い伝票は、明細の列を空にして1行で出す。種類によって持たない項目は空になる。

/** 全種類で同じ順番の、ヘッダーの列 */
export const HEADER_COLUMNS: readonly ExtractColumn[] = [
  { key: "documentId", label: "伝票番号" },
  { key: "documentDate", label: "日付" },
  { key: "partnerId", label: "取引先コード" },
  { key: "partnerName", label: "取引先名" },
  { key: "status", label: "状態" },
  { key: "title", label: "件名" },
  { key: "documentType", label: "伝票種別" },
  { key: "totalAmount", label: "合計金額(税込)" },
  { key: "taxAmount", label: "税額" },
  { key: "personEmployeeNumber", label: "担当者" },
  { key: "inputPersonEmployeeNumber", label: "入力者" },
  { key: "memo", label: "備考" },
];

/** 全種類で同じ順番の、明細の列 */
export const LINE_COLUMNS: readonly ExtractColumn[] = [
  { key: "lineNo", label: "行番号" },
  { key: "itemId", label: "品目コード" },
  { key: "itemName", label: "品目名" },
  { key: "quantity", label: "数量" },
  { key: "unitCode", label: "単位" },
  { key: "unitPrice", label: "単価" },
  { key: "amount", label: "金額" },
  { key: "taxCategoryCode", label: "税区分" },
  { key: "lineMemo", label: "明細備考" },
];

/** 請求だけの明細の列(請求の明細は売上伝票を指す) */
const BILLING_LINE_EXTRA: ExtractColumn = { key: "salesInvoiceId", label: "元の売上伝票番号" };

/** 種類ごとの列(見出しの順番) */
export function columnsOf(type: ExtractDocumentType): ExtractColumn[] {
  return [...HEADER_COLUMNS, ...LINE_COLUMNS, ...(type === "billing" ? [BILLING_LINE_EXTRA] : [])];
}
