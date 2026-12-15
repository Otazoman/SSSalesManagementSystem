import { formatJstDate, todayJst } from "shared/date/jst-date";
import { assertSalesOrdersAdvanceSettled } from "../../../platform/documents/advance-settlement";
import { SalesInvoiceRepository } from "./sales-invoice.repository";
import { assertSalesOrderPartnerMatches, prefetchSalesOrderPartnerLookups } from "./sales-invoice-source-partner";
import { RESOURCE_KEY } from "./sales-invoice-constants";
import type { SearchSalesInvoicesQuery } from "./sales-invoice.schema"; // PERF-14: 一覧と同じ検索条件の型
import { csvSearchConditions } from "../../../platform/csv/csv-search-conditions"; // PERF-14: 監査ログの検索条件
import { buildSalesInvoiceItemInsertRow } from "./sales-invoice-item-mapper";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import {
  parseCsvImportLines,
  createCsvColumnFinder,
  readCsvCell,
  csvImportLineNumbers,
  collectCsvDocumentsMissingField,
  csvSkippedDocumentsNotice,
  appendCsvNotice,
} from "../../../platform/csv/csv-import-table";
import {
  CSV_DOCUMENT_STATUSES,
  csvDocumentHeaderErrors,
  readCsvDocumentCode,
  readCsvDocumentDate,
} from "../../../platform/csv/csv-document-header";
import { RED_SLIP_DOCUMENT_TYPES } from "../../../platform/documents/red-slip";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { parseCsvQuantity } from "../../../platform/quantity/quantity";
import { BadRequestError } from "../../../platform/http/http-error";
import { isSalesInvoiceWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { findSalesRemainingViolations } from "./sales-invoice-remaining-quantity";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import type { RequestScope } from "../../../platform/http/request-scope";

// 売上の伝票種別: 通常売上(SALE)と赤伝(返品・値引・訂正)。売上の登録画面の選択肢と同じ
const SALES_INVOICE_CSV_DOCUMENT_TYPES = ["SALE", ...RED_SLIP_DOCUMENT_TYPES] as const;

// Item8: quote-csv.service.tsと同じ方針。CSVエクスポート・インポートを担当
export class SalesInvoiceCsvService {
  private repo: SalesInvoiceRepository;
  private scope: RequestScope;

  constructor(repo: SalesInvoiceRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // PERF-14: 一覧と同じ検索条件(query)で絞る。条件が無ければ全件(従来どおり)
  async exportCsv(query: SearchSalesInvoicesQuery = {}) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rawData = assertCsvRowLimit(await this.repo.findExportInvoicesWithDetails(query));

    this.scope.recordAudit("EXPORT_SALES_INVOICES_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rawData.length,
      // PERF-14: 検索条件を監査ログに残す(一覧の searchConditions と同じ形)
      searchConditions: csvSearchConditions(query),
    });

    const headers = [
      "id",
      "title",
      "partnerId",
      "salesOrderId",
      "companyDepartment",
      "invoiceDate",
      "status",
      "documentType",
      "originalInvoiceId",
      "totalAmount",
      "taxAmount",
      "memo",
      "billingStatus",
      "salesPersonEmployeeNumber",
      "inputPersonEmployeeNumber",
      "itemId",
      "itemName",
      "inputType",
      "sourceOrderItemId",
      "quantity",
      "unitPrice",
      "unitCode",
      "taxCategoryCode",
      "itemMemo",
    ];

    const rows = rawData.map((row) => {
      const inv = row.sales_invoices;
      const item = row.sales_invoice_items;

      const invDate = inv.invoiceDate
        ? formatJstDate(new Date(inv.invoiceDate))
        : "";

      return [
        csvField(`${inv.id}`),
        csvField(inv.title),
        csvField(`${inv.partnerId}`),
        csvField(inv.salesOrderId),
        csvField(inv.companyDepartment),
        csvField(`${invDate}`),
        csvField(`${inv.status}`),
        csvField(`${inv.documentType}`),
        csvField(inv.originalInvoiceId),
        inv.totalAmount ?? 0,
        inv.taxAmount ?? 0,
        csvField(inv.memo),
        csvField(inv.billingStatus),
        csvField(inv.salesPersonEmployeeNumber),
        csvField(inv.inputPersonEmployeeNumber),
        csvField(item?.itemId),
        csvField(item?.itemName),
        csvField(item?.inputType),
        csvField(item?.sourceOrderItemId),
        item?.quantity ?? 0,
        item?.unitPrice ?? 0,
        csvField(item?.unitCode),
        csvField(item?.taxCategoryCode),
        csvField(item?.memo),
      ].join(",");
    });

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkImportCsv(file: File) {
    // TSK-023: 承認機能が有効な間は、CSV の状態によらず下書き(DRAFT)で取り込む。既存の売上は下書きの時だけ上書きできる
    const approvalEnabled = await isSalesInvoiceWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    const opId = await this.scope.operatorId();
    const text = await file.text();

    const allLines = parseCsvImportLines(text);
    if (!allLines) {
      return { success: true, message: "同期する有効なデータがありませんでした" };
    }

    const getIdx = createCsvColumnFinder(allLines[0]);

    const idxId = getIdx(["id"]);
    const idxTitle = getIdx(["title"]);
    const idxPartnerId = getIdx(["partnerid", "partner_id"]);
    const idxSalesOrderId = getIdx(["salesorderid", "sales_order_id"]);
    const idxCompanyDepartment = getIdx(["companydepartment", "company_department"]);
    const idxInvoiceDate = getIdx(["invoicedate", "invoice_date"]);
    const idxStatus = getIdx(["status"]);
    const idxDocumentType = getIdx(["documenttype", "document_type"]);
    const idxOriginalInvoiceId = getIdx(["originalinvoiceid", "original_invoice_id"]);
    const idxTotalAmount = getIdx(["totalamount", "total_amount"]);
    const idxTaxAmount = getIdx(["taxamount", "tax_amount"]);
    const idxMemo = getIdx(["memo"]);
    const idxBillingStatus = getIdx(["billingstatus", "billing_status"]);
    const idxSalesPerson = getIdx([
      "salespersonemployeenumber",
      "sales_person_employee_number",
    ]);
    const idxInputPerson = getIdx([
      "inputpersonemployeenumber",
      "input_person_employee_number",
    ]);
    const idxItemId = getIdx(["itemid", "item_id"]);
    const idxItemName = getIdx(["itemname", "item_name"]);
    const idxInputType = getIdx(["inputtype", "input_type"]);
    const idxSourceOrderItemId = getIdx(["sourceorderitemid", "source_order_item_id"]);
    const idxQuantity = getIdx(["quantity"]);
    const idxUnitPrice = getIdx(["unitprice", "unit_price"]);
    const idxUnitCode = getIdx(["unitcode", "unit_code"]);
    const idxTaxCategoryCode = getIdx(["taxcategorycode", "tax_category_code"]);
    const idxItemMemo = getIdx(["itemmemo", "item_memo"]);

    let count = 0;
    const clearedInvoiceIds = new Set<string>();
    const invoiceSortOrders = new Map<string, number>();

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    // TSK-016: 取引先と元の伝票の一致の確認で使う明細・伝票は、行ごとではなく最初にまとめて読む
    const cellOf = (cols: string[], idx: number) => (idx === -1 || idx >= cols.length ? null : cols[idx].trim() || null);
    // 伝票種別は空欄なら通常売上(SALE)。誤りの行は下の確認で止めるため、ここでは誤りの行も SALE として扱う(前受の確認を省かない)
    const documentTypeOf = (cols: string[]) => readCsvDocumentCode(cellOf(cols, idxDocumentType), SALES_INVOICE_CSV_DOCUMENT_TYPES)?.value ?? "SALE";
    const partnerLookups = await prefetchSalesOrderPartnerLookups(
      this.repo,
      allLines.slice(1).map((cols) => cellOf(cols, idxSalesOrderId)),
      allLines.slice(1).map((cols) => cellOf(cols, idxSourceOrderItemId)),
    );
    // 取引先が空の行を含む売上は、その売上の行を全て飛ばして報告する(ファイルの行番号つき)
    const lineNos = csvImportLineNumbers(text);
    // 状態・伝票種別・日付の誤りは、書き込む前に全行をまとめて確かめる(1行でも誤りがあれば何も書かない。誤りは行番号つきで全部並べる)
    const headerErrors = allLines.slice(1).flatMap((cols, i) => {
      const id = cellOf(cols, idxId) ?? "";
      if (id === "" || id === "id") return [];
      return csvDocumentHeaderErrors({
        rowNo: lineNos[i + 1],
        status: readCsvCell(cols, idxStatus),
        documentType: { raw: readCsvCell(cols, idxDocumentType), allowed: SALES_INVOICE_CSV_DOCUMENT_TYPES },
        dates: [{ columnName: "invoiceDate", raw: readCsvCell(cols, idxInvoiceDate) }],
      });
    });
    if (headerErrors.length > 0) throw new BadRequestError(headerErrors.join("\n"));
    const blankPartnerDocs = collectCsvDocumentsMissingField(
      allLines.slice(1).map((cols, i) => ({
        id: cellOf(cols, idxId) ?? "",
        missing: cellOf(cols, idxPartnerId) === null,
        lineNo: lineNos[i + 1],
      })),
    );
    // TSK-023: 承認機能が有効な間は、書き込む前に全行を確かめる(下書き以外の既存の売上が1行でもあれば1件も書かない)。
    // 行の対象は下の取込の行と同じ条件で選ぶ
    if (approvalEnabled) {
      const overwriteRows = allLines.slice(1).flatMap((cols, i) => {
        const key = cellOf(cols, idxId) ?? "";
        return key !== "" && key !== "id" && !blankPartnerDocs.has(key) ? [{ rowNo: i + 2, key }] : [];
      });
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: overwriteRows,
        existingStatusByKey: await this.repo.findInvoiceStatusesByIds([...new Set(overwriteRows.map((r) => r.key))]),
        overwritableStatuses: ["DRAFT"],
        label: "売上",
      });
      if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
    }
    // 取り込む行(下の取込と同じ条件): 売上番号と取引先があり、取引先が空の売上でない。書く前に、その行の全部を確かめる
    const isImportedRow = (cols: string[]) => {
      const id = cellOf(cols, idxId) ?? "";
      return id !== "" && id !== "id" && cellOf(cols, idxPartnerId) !== null && !blankPartnerDocs.has(id);
    };
    const importedRows = allLines.slice(1).filter(isImportedRow);

    // REQ-030 手順7・BUG-147: 前受の受注で入金が済んでいない受注の売上(SALE)は取り込めない。
    // 伝票のヘッダーの受注と、取り込む明細の受注明細が参照する受注を、まとめて読んだ分(prefetch)で確かめる
    const advanceOrderIds: Array<string | null> = [];
    for (const cols of importedRows.filter((row) => documentTypeOf(row) === "SALE")) {
      advanceOrderIds.push(cellOf(cols, idxSalesOrderId));
      const sourceOrderItemId = cellOf(cols, idxSourceOrderItemId);
      if (sourceOrderItemId && cellOf(cols, idxItemId)) {
        advanceOrderIds.push((await partnerLookups.findSalesOrderItemById(sourceOrderItemId))?.salesOrderId ?? null);
      }
    }
    await assertSalesOrdersAdvanceSettled(this.scope.env.DB, advanceOrderIds, "売上を登録");

    // BUG-141: 残数量の検証。伝票ごとに、取り込む明細(品目がある行)を数える。ファイルの売上番号は上書きされるため、
    // その売上の既存の承認済みの数量は数えない。この取込で承認済みになる売上は、承認済みの合計として確かめる(承認済みの返品は引く)
    const quantityDocs = new Map<
      string,
      { id: string; documentType: string; approvedByThisWrite: boolean; items: Array<{ sourceOrderItemId: string; quantity: number }> }
    >();
    for (const cols of importedRows) {
      const id = cellOf(cols, idxId) ?? "";
      let doc = quantityDocs.get(id);
      if (!doc) {
        // 伝票の内容は、取込で最初に読む行の値(下の upsertInvoiceFromCsv と同じ)
        const statusValue = approvalEnabled
          ? "DRAFT"
          : (readCsvDocumentCode(readCsvCell(cols, idxStatus), CSV_DOCUMENT_STATUSES)?.value ?? "DRAFT");
        doc = {
          id,
          documentType: readCsvDocumentCode(readCsvCell(cols, idxDocumentType), SALES_INVOICE_CSV_DOCUMENT_TYPES)?.value ?? "SALE",
          approvedByThisWrite: !approvalEnabled && statusValue === "APPROVED",
          items: [],
        };
        quantityDocs.set(id, doc);
      }
      if (cellOf(cols, idxItemId)) {
        doc.items.push({
          sourceOrderItemId: readCsvCell(cols, idxSourceOrderItemId) ?? "",
          quantity: parseCsvQuantity(readCsvCell(cols, idxQuantity), 1),
        });
      }
    }
    const settings = (await getCompanySettings(this.scope.env.COMPANY_SETTINGS)) ?? {};
    const quantityViolations = await findSalesRemainingViolations(this.repo, settings, [...quantityDocs.values()], {
      excludeInvoiceIds: [...quantityDocs.keys()],
      missingOrderItem: "skip",
    });
    if (quantityViolations.length > 0) {
      throw new BadRequestError(
        quantityViolations.map((v) => `CSVの売上[${v.invoiceIds.join(", ")}]: ${v.message}`).join("\n"),
      );
    }

    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const cols of allLines.slice(1)) {
      if (cols.length <= idxId || !cols[idxId]) continue;
      const id = cols[idxId].trim();
      const partnerId =
        idxPartnerId !== -1 && cols[idxPartnerId] ? cols[idxPartnerId].trim() : "";
      if (!id || id === "id" || !partnerId || blankPartnerDocs.has(id)) continue;

      const getCellVal = (idx: number) => readCsvCell(cols, idx);

      // BUG-050: 行ごとに、取引先と元の受注の得意先が一致することを確認する
      // (commit() より前に止めるため、1行でも異なれば1件も取り込まない)
      await assertSalesOrderPartnerMatches(
        partnerLookups,
        partnerId,
        getCellVal(idxSalesOrderId),
        [getCellVal(idxSourceOrderItemId)],
        `CSVの売上[${id}]: `,
      );

      if (!clearedInvoiceIds.has(id)) {
        await tx.repo.deleteInvoiceItems(id);
        clearedInvoiceIds.add(id);
        invoiceSortOrders.set(id, 0);

        const rawInvoiceDate = getCellVal(idxInvoiceDate);
        const rawStatus = getCellVal(idxStatus);
        const rawDocumentType = getCellVal(idxDocumentType);
        const rawTotal = getCellVal(idxTotalAmount);
        const rawTax = getCellVal(idxTaxAmount);

        await tx.repo.upsertInvoiceFromCsv({
          id,
          title: getCellVal(idxTitle),
          partnerId,
          salesOrderId: getCellVal(idxSalesOrderId),
          companyDepartment: getCellVal(idxCompanyDepartment),
          invoiceDate: readCsvDocumentDate(rawInvoiceDate, "invoiceDate") ?? new Date(`${todayJst()}T00:00:00Z`),
          status: approvalEnabled ? "DRAFT" : (readCsvDocumentCode(rawStatus, CSV_DOCUMENT_STATUSES)?.value ?? "DRAFT"),
          documentType: readCsvDocumentCode(rawDocumentType, SALES_INVOICE_CSV_DOCUMENT_TYPES)?.value ?? "SALE",
          originalInvoiceId: getCellVal(idxOriginalInvoiceId),
          totalAmount: rawTotal ? Number(rawTotal) : 0,
          taxAmount: rawTax ? Number(rawTax) : 0,
          memo: getCellVal(idxMemo),
          billingStatus: getCellVal(idxBillingStatus) || "UNBILLED",
          salesPersonEmployeeNumber: getCellVal(idxSalesPerson),
          inputPersonEmployeeNumber: getCellVal(idxInputPerson) || opId,
          createdBy: opId,
          createdAt: new Date(),
          updatedBy: opId,
          updatedAt: new Date(),
        });
      }

      const itemId = getCellVal(idxItemId);
      if (itemId) {
        const currentSortOrder = invoiceSortOrders.get(id) || 0;
        const rawQty = getCellVal(idxQuantity);
        const rawPrice = getCellVal(idxUnitPrice);
        const qQty = parseCsvQuantity(rawQty, 1);
        const qPrice = rawPrice ? Number(rawPrice) : 0;

        const rawInputType = getCellVal(idxInputType);
        const normalizedInputType =
          rawInputType?.toUpperCase() === "MASTER" || rawInputType?.toUpperCase() === "DIRECT"
            ? rawInputType.toUpperCase()
            : null;

        await tx.repo.insertInvoiceItem(
          buildSalesInvoiceItemInsertRow(
            {
              itemId,
              itemName: getCellVal(idxItemName),
              inputType: normalizedInputType,
              sourceOrderItemId: getCellVal(idxSourceOrderItemId),
              quantity: qQty,
              unitPrice: qPrice,
              costPrice: null,
              memo: getCellVal(idxItemMemo),
              unitCode: getCellVal(idxUnitCode),
              taxCategoryCode: getCellVal(idxTaxCategoryCode),
            },
            id,
            currentSortOrder,
          ),
        );

        invoiceSortOrders.set(id, currentSortOrder + 1);
      }
      count++;
    }
    await tx.commit();

    this.scope.recordAudit("BULK_IMPORT_SALES_INVOICES_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
    });

    const partnerNotice = csvSkippedDocumentsNotice("取引先が空", blankPartnerDocs);
    return {
      success: true,
      message: appendCsvNotice(
        approvalEnabled
          ? csvApprovalImportMessage(clearedInvoiceIds.size, "draft")
          : `CSVから ${clearedInvoiceIds.size} 件の売上データ(総明細行数: ${count}行)をインポート・完全同期しました`,
        partnerNotice,
      ),
    };
  }
}
