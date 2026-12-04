import {
  EXTRACT_CSV_MAX_ROWS,
  EXTRACT_PREVIEW_LIMIT,
  EXTRACT_STATUSES,
  type ExtractDocumentType,
  type ExtractPreviewResponse,
  type ExtractQuery,
  type ExtractRow,
} from "shared/analytics/extract";
import { formatJstDate, todayJst } from "shared/date/jst-date";
import { BadRequestError } from "../../../platform/http/http-error";
import type { RequestScope } from "../../../platform/http/request-scope";
import { buildCsvContent, csvField, withBom } from "../../../platform/csv/csv-writer";
import { countExtractRows, findExtractRows, type ExtractFilters, type ExtractSourceRow } from "./extract.repository";
import { columnsOf } from "./extract-columns";
import type { AppDb } from "../../../platform/db/create-db";

export const EXTRACT_RESOURCE_KEY = "analytics_extract";

/** CSV の上限を超えた時の文言(件数の上限は shared の定数) */
export function extractTooManyRowsMessage(maxRows: number = EXTRACT_CSV_MAX_ROWS): string {
  return `件数が多すぎます。条件を絞ってください(上限 ${maxRows.toLocaleString("en-US")} 行)`;
}

/** 種類ごとに、指定できない状態は 400 にする */
function assertStatusAllowed(query: ExtractQuery): void {
  if (query.status === undefined) return;
  if (!EXTRACT_STATUSES[query.type].includes(query.status)) {
    throw new BadRequestError("この種類の伝票には指定できない状態です");
  }
}

function filtersOf(query: ExtractQuery): ExtractFilters {
  return {
    from: query.from,
    to: query.to,
    partnerId: query.partnerId,
    itemId: query.itemId,
    status: query.status,
  };
}

/** 1行の値(見出しのキーごと)。明細の無い伝票は明細の値を空にする */
function valuesOf(type: ExtractDocumentType, row: ExtractSourceRow): Record<string, string | number | null> {
  const hasAmountColumn = row.amount !== undefined;
  const quantity = row.quantity ?? null;
  const unitPrice = row.unitPrice ?? null;
  // 金額の列が無い種類(購買申請・発注)は、数量 × 単価 で出す
  const amount = hasAmountColumn
    ? (row.amount ?? null)
    : quantity !== null && unitPrice !== null
      ? Math.round(quantity * unitPrice)
      : null;
  const hasLine = row.lineSortOrder !== undefined && row.lineSortOrder !== null;
  return {
    documentId: row.documentId,
    documentDate: row.documentDate ? formatJstDate(row.documentDate) : null,
    partnerId: row.partnerId ?? null,
    partnerName: row.partnerName ?? null,
    status: row.status,
    title: row.title ?? null,
    documentType: row.documentType ?? null,
    totalAmount: row.totalAmount ?? null,
    taxAmount: row.taxAmount ?? null,
    personEmployeeNumber: row.personEmployeeNumber ?? null,
    inputPersonEmployeeNumber: row.inputPersonEmployeeNumber ?? null,
    memo: row.memo ?? null,
    lineNo: hasLine ? (row.lineSortOrder as number) + 1 : null,
    itemId: row.itemId ?? null,
    itemName: row.itemName ?? null,
    quantity,
    unitCode: row.unitCode ?? null,
    unitPrice,
    amount,
    taxCategoryCode: row.taxCategoryCode ?? null,
    lineMemo: row.lineMemo ?? null,
    ...(type === "billing" ? { salesInvoiceId: row.salesInvoiceId ?? null } : {}),
  };
}

export class ExtractService {
  constructor(
    private readonly db: AppDb,
    private readonly scope: RequestScope,
    /** CSV の行数の上限(テストで差し替えられるように、既定は shared の定数) */
    private readonly csvMaxRows: number = EXTRACT_CSV_MAX_ROWS,
  ) {}

  /** プレビュー: 先頭の行(EXTRACT_PREVIEW_LIMIT 行)と総件数 */
  async preview(query: ExtractQuery): Promise<ExtractPreviewResponse> {
    assertStatusAllowed(query);
    const filters = filtersOf(query);
    const [totalCount, sourceRows] = await Promise.all([
      countExtractRows(this.db, query.type, filters),
      findExtractRows(this.db, query.type, filters, EXTRACT_PREVIEW_LIMIT),
    ]);
    const columns = columnsOf(query.type);
    return {
      type: query.type,
      columns,
      rows: sourceRows.map((row) => valuesOf(query.type, row) as ExtractRow),
      totalCount,
      previewLimit: EXTRACT_PREVIEW_LIMIT,
    };
  }

  /** CSV(BOM 付き)。件数を先に SQL で数え、上限を超えたら 400(行は取り出さない) */
  async exportCsv(query: ExtractQuery): Promise<string> {
    assertStatusAllowed(query);
    const filters = filtersOf(query);
    const totalCount = await countExtractRows(this.db, query.type, filters);
    if (totalCount > this.csvMaxRows) {
      throw new BadRequestError(extractTooManyRowsMessage(this.csvMaxRows));
    }
    const sourceRows = await findExtractRows(this.db, query.type, filters);

    this.scope.recordAudit("EXPORT_ANALYTICS_EXTRACT_CSV", EXTRACT_RESOURCE_KEY, query.type, null, {
      recordCount: sourceRows.length,
      from: query.from ?? null,
      to: query.to ?? null,
      partnerId: query.partnerId ?? null,
      itemId: query.itemId ?? null,
      status: query.status ?? null,
    });

    const columns = columnsOf(query.type);
    const rows = sourceRows.map((row) => {
      const values = valuesOf(query.type, row);
      return columns
        .map((column) => {
          const value = values[column.key] ?? null;
          // 数値は引用符で囲まず、そのまま出す(既存の CSV と同じ)
          return typeof value === "number" ? String(value) : csvField(value);
        })
        .join(",");
    });
    return withBom(buildCsvContent(columns.map((column) => column.label), rows));
  }
}

/** CSV のファイル名(種類と今日の日付・JST) */
export function extractCsvFileName(type: ExtractDocumentType): string {
  return `analytics_extract_${type}_${todayJst()}.csv`;
}
