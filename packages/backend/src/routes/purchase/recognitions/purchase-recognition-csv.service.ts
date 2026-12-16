import { formatJstDate, todayJst } from "shared/date/jst-date";
import { assertPurchaseOrdersAdvanceSettled } from "../../../platform/documents/advance-settlement";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { findPurchaseRemainingViolations } from "./purchase-recognition-remaining-quantity";
import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { assertPurchaseOrderPartnerMatches, prefetchPurchaseOrderPartnerLookups } from "./purchase-recognition-source-partner";
import { RESOURCE_KEY } from "./purchase-recognition-constants";
import type { SearchPurchaseRecognitionsQuery } from "./purchase-recognition.schema"; // PERF-14: 一覧と同じ検索条件の型
import { csvSearchConditions } from "../../../platform/csv/csv-search-conditions"; // PERF-14: 監査ログの検索条件
import { buildPurchaseRecognitionItemInsertRow } from "./purchase-recognition-item-mapper";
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
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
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
import { isPurchaseRecognitionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import type { RequestScope } from "../../../platform/http/request-scope";

// 仕入の伝票種別: 通常仕入(PURCHASE)と赤伝(返品・値引・訂正)。仕入の登録画面の選択肢と同じ
const PURCHASE_RECOGNITION_CSV_DOCUMENT_TYPES = ["PURCHASE", ...RED_SLIP_DOCUMENT_TYPES] as const;

// Item10: sales-invoice-csv.service.tsと同じ方針。CSVエクスポート・インポートを担当
export class PurchaseRecognitionCsvService {
  private repo: PurchaseRecognitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRecognitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // PERF-14: 一覧と同じ検索条件(query)で絞る。条件が無ければ全件(従来どおり)
  async exportCsv(query: SearchPurchaseRecognitionsQuery = {}) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rawData = assertCsvRowLimit(await this.repo.findExportRecognitionsWithDetails(query));

    this.scope.recordAudit(
      "EXPORT_PURCHASE_RECOGNITIONS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rawData.length,
      // PERF-14: 検索条件を監査ログに残す(一覧の searchConditions と同じ形)
      searchConditions: csvSearchConditions(query),
    },
    );

    const headers = [
      "id",
      "title",
      "partnerId",
      "orderId",
      "companyDepartment",
      "recognitionDate",
      "status",
      "documentType",
      "originalRecognitionId",
      "totalAmount",
      "taxAmount",
      "memo",
      "paymentStatus",
      "purchasePersonEmployeeNumber",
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
      const rec = row.purchase_recognitions;
      const item = row.purchase_recognition_items;

      const recDate = rec.recognitionDate
        ? formatJstDate(new Date(rec.recognitionDate))
        : "";

      return [
        csvField(`${rec.id}`),
        csvField(rec.title),
        csvField(`${rec.partnerId}`),
        csvField(rec.orderId),
        csvField(rec.companyDepartment),
        csvField(`${recDate}`),
        csvField(`${rec.status}`),
        csvField(`${rec.documentType}`),
        csvField(rec.originalRecognitionId),
        rec.totalAmount ?? 0,
        rec.taxAmount ?? 0,
        csvField(rec.memo),
        csvField(rec.paymentStatus),
        csvField(rec.purchasePersonEmployeeNumber),
        csvField(rec.inputPersonEmployeeNumber),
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
    const idxOrderId = getIdx(["orderid", "order_id"]);
    const idxCompanyDepartment = getIdx(["companydepartment", "company_department"]);
    const idxRecognitionDate = getIdx(["recognitiondate", "recognition_date"]);
    const idxStatus = getIdx(["status"]);
    const idxDocumentType = getIdx(["documenttype", "document_type"]);
    const idxOriginalRecognitionId = getIdx(["originalrecognitionid", "original_recognition_id"]);
    const idxTotalAmount = getIdx(["totalamount", "total_amount"]);
    const idxTaxAmount = getIdx(["taxamount", "tax_amount"]);
    const idxMemo = getIdx(["memo"]);
    const idxPaymentStatus = getIdx(["paymentstatus", "payment_status"]);
    const idxPurchasePerson = getIdx([
      "purchasepersonemployeenumber",
      "purchase_person_employee_number",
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
    const clearedRecognitionIds = new Set<string>();
    const recognitionSortOrders = new Map<string, number>();

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    // TSK-016: 取引先と元の伝票の一致の確認で使う明細・伝票は、行ごとではなく最初にまとめて読む
    const cellOf = (cols: string[], idx: number) => (idx === -1 || idx >= cols.length ? null : cols[idx].trim() || null);
    // 取引先が空の行を含む仕入は、その仕入の行を全て飛ばして報告する(ファイルの行番号つき)。飛ばす仕入は下の確認の対象にもしない
    const lineNos = csvImportLineNumbers(text);
    const blankPartnerDocs = collectCsvDocumentsMissingField(
      allLines.slice(1).map((cols, i) => ({
        id: readCsvCell(cols, idxId) ?? "",
        missing: readCsvCell(cols, idxPartnerId) === null,
        lineNo: lineNos[i + 1],
      })),
    );
    // 伝票種別は空欄なら通常仕入(PURCHASE)。誤りの行は下の確認で止めるため、ここでは誤りの行も PURCHASE として扱う(前払の確認を省かない)
    const documentTypeOf = (cols: string[]) =>
      readCsvDocumentCode(cellOf(cols, idxDocumentType), PURCHASE_RECOGNITION_CSV_DOCUMENT_TYPES)?.value ?? "PURCHASE";
    // 状態・伝票種別・日付の誤りは、書き込む前に全行をまとめて確かめる(1行でも誤りがあれば何も書かない。誤りは行番号つきで全部並べる)
    const headerErrors = allLines.slice(1).flatMap((cols, i) => {
      const id = readCsvCell(cols, idxId) ?? "";
      if (id === "" || id === "id") return [];
      return csvDocumentHeaderErrors({
        rowNo: lineNos[i + 1],
        status: readCsvCell(cols, idxStatus),
        documentType: { raw: readCsvCell(cols, idxDocumentType), allowed: PURCHASE_RECOGNITION_CSV_DOCUMENT_TYPES },
        dates: [{ columnName: "recognitionDate", raw: readCsvCell(cols, idxRecognitionDate) }],
      });
    });
    if (headerErrors.length > 0) throw new BadRequestError(headerErrors.join("\n"));
    const partnerLookups = await prefetchPurchaseOrderPartnerLookups(
      this.repo,
      allLines.slice(1).map((cols) => cellOf(cols, idxOrderId)),
      allLines.slice(1).map((cols) => cellOf(cols, idxSourceOrderItemId)),
    );
    // TSK-023: 承認機能が有効な間は、伝票は下書きで取り込む。既存の行は下書きのものだけ上書きでき、
    // それ以外があれば行ごとの誤りを返し、1件も書き込まない(書き込みの前に既存の状態をまとめて読む)
    const approvalEnabled = await isPurchaseRecognitionWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    if (approvalEnabled) {
      const csvRows = allLines.slice(1).flatMap((cols, index) => {
        const id = cols.length > idxId && cols[idxId] ? cols[idxId].trim() : "";
        const partnerId = idxPartnerId !== -1 && cols[idxPartnerId] ? cols[idxPartnerId].trim() : "";
        return id && id !== "id" && partnerId && !blankPartnerDocs.has(id) ? [{ rowNo: index + 2, key: id }] : [];
      });
      const existingStatusByKey = new Map<string, string | null>();
      for (const row of await this.repo.findRecognitionStatusesByIds(csvRows.map((r) => r.key))) {
        existingStatusByKey.set(row.id, row.status);
      }
      const errors = collectCsvOverwriteErrors({
        rows: csvRows,
        existingStatusByKey,
        overwritableStatuses: ["DRAFT"],
        label: "仕入",
      });
      if (errors.length > 0) throw new BadRequestError(errors.join("\n"));
    }
    // 取り込む行(下の取込と同じ条件): 仕入番号と取引先があり、取引先が空の仕入でない。書く前に、その行の全部を確かめる
    const isImportedRow = (cols: string[]) => {
      const id = cellOf(cols, idxId) ?? "";
      return id !== "" && id !== "id" && cellOf(cols, idxPartnerId) !== null && !blankPartnerDocs.has(id);
    };
    const importedRows = allLines.slice(1).filter(isImportedRow);

    // REQ-030 手順7・BUG-147: 前払の発注で支払が済んでいない発注の仕入(PURCHASE)は取り込めない。
    // 伝票のヘッダーの発注と、取り込む明細の発注明細が参照する発注を、まとめて読んだ分(prefetch)で確かめる
    const advanceOrderIds: Array<string | null> = [];
    for (const cols of importedRows.filter((row) => documentTypeOf(row) === "PURCHASE")) {
      advanceOrderIds.push(cellOf(cols, idxOrderId));
      const sourceOrderItemId = cellOf(cols, idxSourceOrderItemId);
      if (sourceOrderItemId && cellOf(cols, idxItemId)) {
        advanceOrderIds.push((await partnerLookups.findOrderItemById(sourceOrderItemId))?.orderId ?? null);
      }
    }
    await assertPurchaseOrdersAdvanceSettled(this.scope.env.DB, advanceOrderIds, "仕入を登録");

    // BUG-141: 残数量の検証。伝票ごとに、取り込む明細(品目がある行)を数える。ファイルの仕入番号は上書きされるため、
    // その仕入の既存の承認済みの数量は数えない。この取込で承認済みになる仕入は、承認済みの合計として確かめる(承認済みの返品は引く)
    const quantityDocs = new Map<
      string,
      { id: string; documentType: string; approvedByThisWrite: boolean; items: Array<{ sourceOrderItemId: string; quantity: number }> }
    >();
    for (const cols of importedRows) {
      const id = cellOf(cols, idxId) ?? "";
      let doc = quantityDocs.get(id);
      if (!doc) {
        // 伝票の内容は、取込で最初に読む行の値(下の upsertRecognitionFromCsv と同じ)
        const statusValue = approvalEnabled
          ? "DRAFT"
          : (readCsvDocumentCode(readCsvCell(cols, idxStatus), CSV_DOCUMENT_STATUSES)?.value ?? "DRAFT");
        doc = {
          id,
          documentType: readCsvDocumentCode(readCsvCell(cols, idxDocumentType), PURCHASE_RECOGNITION_CSV_DOCUMENT_TYPES)?.value ?? "PURCHASE",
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
    const quantityViolations = await findPurchaseRemainingViolations(this.repo, settings, [...quantityDocs.values()], {
      excludeRecognitionIds: [...quantityDocs.keys()],
      missingOrderItem: "skip",
    });
    if (quantityViolations.length > 0) {
      throw new BadRequestError(
        quantityViolations.map((v) => `CSVの仕入[${v.recognitionIds.join(", ")}]: ${v.message}`).join("\n"),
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

      // BUG-050: 行ごとに、取引先と元の発注の仕入先が一致することを確認する
      // (commit() より前に止めるため、1行でも異なれば1件も取り込まない)
      await assertPurchaseOrderPartnerMatches(
        partnerLookups,
        partnerId,
        getCellVal(idxOrderId),
        [getCellVal(idxSourceOrderItemId)],
        `CSVの仕入[${id}]: `,
      );

      if (!clearedRecognitionIds.has(id)) {
        await tx.repo.deleteRecognitionItems(id);
        clearedRecognitionIds.add(id);
        recognitionSortOrders.set(id, 0);

        const rawRecognitionDate = getCellVal(idxRecognitionDate);
        const rawStatus = getCellVal(idxStatus);
        const rawDocumentType = getCellVal(idxDocumentType);
        const rawTotal = getCellVal(idxTotalAmount);
        const rawTax = getCellVal(idxTaxAmount);

        await tx.repo.upsertRecognitionFromCsv({
          id,
          title: getCellVal(idxTitle),
          partnerId,
          orderId: getCellVal(idxOrderId),
          companyDepartment: getCellVal(idxCompanyDepartment),
          recognitionDate: readCsvDocumentDate(rawRecognitionDate, "recognitionDate") ?? new Date(`${todayJst()}T00:00:00Z`),
          // TSK-023: 承認機能が有効な間は、CSV の状態を使わず下書きで取り込む
          status: approvalEnabled ? "DRAFT" : (readCsvDocumentCode(rawStatus, CSV_DOCUMENT_STATUSES)?.value ?? "DRAFT"),
          documentType: readCsvDocumentCode(rawDocumentType, PURCHASE_RECOGNITION_CSV_DOCUMENT_TYPES)?.value ?? "PURCHASE",
          originalRecognitionId: getCellVal(idxOriginalRecognitionId),
          totalAmount: rawTotal ? Number(rawTotal) : 0,
          taxAmount: rawTax ? Number(rawTax) : 0,
          memo: getCellVal(idxMemo),
          paymentStatus: getCellVal(idxPaymentStatus) || "UNPAID",
          purchasePersonEmployeeNumber: getCellVal(idxPurchasePerson),
          inputPersonEmployeeNumber: getCellVal(idxInputPerson) || opId,
          createdBy: opId,
          createdAt: new Date(),
          updatedBy: opId,
          updatedAt: new Date(),
        });
      }

      const itemId = getCellVal(idxItemId);
      if (itemId) {
        const currentSortOrder = recognitionSortOrders.get(id) || 0;
        const rawQty = getCellVal(idxQuantity);
        const rawPrice = getCellVal(idxUnitPrice);
        const qQty = parseCsvQuantity(rawQty, 1);
        const qPrice = rawPrice ? Number(rawPrice) : 0;

        const rawInputType = getCellVal(idxInputType);
        const normalizedInputType =
          rawInputType?.toUpperCase() === "MASTER" || rawInputType?.toUpperCase() === "DIRECT"
            ? rawInputType.toUpperCase()
            : null;

        await tx.repo.insertRecognitionItem(
          buildPurchaseRecognitionItemInsertRow(
            {
              itemId,
              itemName: getCellVal(idxItemName),
              inputType: normalizedInputType,
              sourceOrderItemId: getCellVal(idxSourceOrderItemId),
              quantity: qQty,
              unitPrice: qPrice,
              memo: getCellVal(idxItemMemo),
              unitCode: getCellVal(idxUnitCode),
              taxCategoryCode: getCellVal(idxTaxCategoryCode),
            },
            id,
            currentSortOrder,
          ),
        );

        recognitionSortOrders.set(id, currentSortOrder + 1);
      }
      count++;
    }
    await tx.commit();

    this.scope.recordAudit(
      "BULK_IMPORT_PURCHASE_RECOGNITIONS_CSV",
      RESOURCE_KEY,
      "BULK_OPERATION",
      null,
      {
        processedCount: count,
      },
    );

    const partnerNotice = csvSkippedDocumentsNotice("取引先が空", blankPartnerDocs);
    if (approvalEnabled) {
      return { success: true, message: appendCsvNotice(csvApprovalImportMessage(clearedRecognitionIds.size, "draft"), partnerNotice) };
    }
    return {
      success: true,
      message: appendCsvNotice(
        `CSVから ${clearedRecognitionIds.size} 件の仕入データ(総明細行数: ${count}行)をインポート・完全同期しました`,
        partnerNotice,
      ),
    };
  }
}
