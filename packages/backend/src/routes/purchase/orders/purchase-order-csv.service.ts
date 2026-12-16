import { formatJstDate, todayJst } from "shared/date/jst-date";
import { BadRequestError } from "../../../platform/http/http-error";
import { parseCsvTransactionType } from "../../../platform/documents/transaction-type";
import { createLineIdChecker } from "../../../platform/csv/line-id";
import { PurchaseOrderRepository } from "./purchase-order.repository";
import { RESOURCE_KEY } from "./purchase-order-constants";
import type { SearchOrdersQuery } from "./purchase-order.schema"; // PERF-14: 一覧と同じ検索条件の型
import { csvSearchConditions } from "../../../platform/csv/csv-search-conditions"; // PERF-14: 監査ログの検索条件
import { buildPurchaseOrderItemInsertRow } from "./purchase-order-item-mapper";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import { parseCsvImportLines, createCsvColumnFinder, readCsvCell, csvImportLineNumbers } from "../../../platform/csv/csv-import-table";
import { normalizeCsvDate } from "../../../platform/csv/csv-date";
import {
  CSV_DOCUMENT_STATUSES,
  csvDocumentHeaderErrors,
  readCsvDocumentCode,
  readCsvDocumentDate,
} from "../../../platform/csv/csv-document-header";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { parseCsvQuantity } from "../../../platform/quantity/quantity";
import { isPurchaseOrderWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import type { RequestScope } from "../../../platform/http/request-scope";

// purchase-requisition-csv.service.tsと同じ方針。CSVエクスポート・インポートを担当
export class PurchaseOrderCsvService {
  private repo: PurchaseOrderRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseOrderRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // PERF-14: 一覧と同じ検索条件(query)で絞る。条件が無ければ全件(従来どおり)
  async exportCsv(query: SearchOrdersQuery = {}) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rawData = assertCsvRowLimit(await this.repo.findExportOrdersWithDetails(query));

    this.scope.recordAudit("EXPORT_PURCHASE_ORDERS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rawData.length,
      // PERF-14: 検索条件を監査ログに残す(一覧の searchConditions と同じ形)
      searchConditions: csvSearchConditions(query),
    });

    const headers = [
      "id",
      "requestId",
      "partnerId",
      "title",
      "orderDate",
      "status",
      "projectId",
      "totalAmount",
      "taxAmount",
      "memo",
      "companyName",
      "companyDepartment",
      "companyAddress",
      "companyTel",
      "companyFax",
      "deliveryDate",
      "deliveryPlace",
      "deliveryPlaceAddress",
      "paymentTerms",
      "purchasePersonEmployeeNumber",
      "inputPersonEmployeeNumber",
      "isPaid",
      // REQ-030 手順5: 取引区分(NORMAL=通常、ADVANCE=前払)
      "transactionType",
      // 明細ID。仕入のCSV(sourceOrderItemId)から発注明細を指すために使う。取り込み直しても同じIDになる
      "lineId",
      "itemId",
      "itemName",
      "inputType",
      "quantity",
      "unitPrice",
      "unitCode",
      "taxCategoryCode",
      "itemMemo",
      // 新規要望(2026-10-18): 明細行ごとの希望納期・回答納期(YYYY-MM-DD)
      "requestedDeliveryDate",
      "answeredDeliveryDate",
      // 新規要望(2026-10-18): 受注明細・購買申請明細とのつながり。取り込み直してもつながりを保ち、
      // 回答納期を受注の納期へ反映できるようにする
      "salesOrderItemId",
      "purchaseRequestItemId",
    ];

    const rows = rawData.map((row) => {
      const o = row.orders;
      const item = row.order_items;

      return [
        csvField(`${o.id}`),
        csvField(`${o.requestId || ""}`),
        csvField(`${o.partnerId || ""}`),
        csvField(o.title),
        csvField(`${o.orderDate ? formatJstDate(new Date(o.orderDate)) : ""}`),
        csvField(`${o.status}`),
        csvField(`${o.projectId || ""}`),
        o.totalAmount ?? 0,
        o.taxAmount ?? 0,
        csvField(o.memo),
        csvField(o.companyName),
        csvField(o.companyDepartment),
        csvField(o.companyAddress),
        csvField(`${o.companyTel || ""}`),
        csvField(`${o.companyFax || ""}`),
        csvField(`${o.deliveryDate || ""}`),
        csvField(o.deliveryPlace),
        csvField(o.deliveryPlaceAddress),
        csvField(o.paymentTerms),
        csvField(`${o.purchasePersonEmployeeNumber || ""}`),
        csvField(`${o.inputPersonEmployeeNumber || ""}`),
        o.isPaid ? "TRUE" : "FALSE",
        csvField(o.transactionType),
        csvField(item?.id),
        csvField(`${item?.itemId || ""}`),
        csvField(item?.itemName),
        csvField(`${item?.inputType || "MASTER"}`),
        item?.quantity ?? 0,
        item?.unitPrice ?? 0,
        csvField(`${item?.unitCode || ""}`),
        csvField(`${item?.taxCategoryCode || ""}`),
        csvField(item?.memo),
        csvField(item?.requestedDeliveryDate),
        csvField(item?.answeredDeliveryDate),
        csvField(item?.salesOrderItemId),
        csvField(item?.purchaseRequestItemId),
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
    const idxRequestId = getIdx(["requestid", "request_id"]);
    const idxPartnerId = getIdx(["partnerid", "partner_id"]);
    const idxTitle = getIdx(["title"]);
    const idxOrderDate = getIdx(["orderdate", "order_date"]);
    const idxStatus = getIdx(["status"]);
    const idxProjectId = getIdx(["projectid", "project_id"]);
    const idxTotalAmount = getIdx(["totalamount", "total_amount"]);
    const idxTaxAmount = getIdx(["taxamount", "tax_amount"]);
    const idxMemo = getIdx(["memo"]);
    const idxCompanyName = getIdx(["companyname", "company_name"]);
    const idxCompanyDepartment = getIdx(["companydepartment", "company_department"]);
    const idxCompanyAddress = getIdx(["companyaddress", "company_address"]);
    const idxCompanyTel = getIdx(["companytel", "company_tel"]);
    const idxCompanyFax = getIdx(["companyfax", "company_fax"]);
    const idxDeliveryDate = getIdx(["deliverydate", "delivery_date"]);
    const idxDeliveryPlace = getIdx(["deliveryplace", "delivery_place"]);
    // REQ-009: 納品場所の所在地(列が無い CSV はそのまま取り込める)
    const idxDeliveryPlaceAddress = getIdx(["deliveryplaceaddress", "delivery_place_address"]);
    const idxPaymentTerms = getIdx(["paymentterms", "payment_terms"]);
    const idxPurchasePerson = getIdx([
      "purchasepersonemployeenumber",
      "purchase_person_employee_number",
    ]);
    const idxInputPerson = getIdx(["inputpersonemployeenumber", "input_person_employee_number"]);
    // REQ-030 手順5: 取引区分の列は任意(列が無ければ、新規は通常・既存は今のまま)
    const idxTransactionType = getIdx(["transactiontype", "transaction_type"]);
    const idxLineId = getIdx(["lineid", "line_id"]);
    const idxItemId = getIdx(["itemid", "item_id"]);
    const idxItemName = getIdx(["itemname", "item_name"]);
    const idxInputType = getIdx(["inputtype", "input_type"]);
    const idxQuantity = getIdx(["quantity"]);
    const idxUnitPrice = getIdx(["unitprice", "unit_price"]);
    const idxUnitCode = getIdx(["unitcode", "unit_code"]);
    const idxTaxCategoryCode = getIdx(["taxcategorycode", "tax_category_code"]);
    const idxItemMemo = getIdx(["itemmemo", "item_memo"]);
    const idxRequestedDeliveryDate = getIdx(["requesteddeliverydate", "requested_delivery_date"]);
    const idxAnsweredDeliveryDate = getIdx(["answereddeliverydate", "answered_delivery_date"]);
    const idxSalesOrderItemId = getIdx(["salesorderitemid", "sales_order_item_id"]);
    const idxPurchaseRequestItemId = getIdx(["purchaserequestitemid", "purchase_request_item_id"]);

    // 紐付け列に存在しない明細IDがあると、FK制約で取込全体が500エラーになるため、先に検証して分かりやすく止める
    const collectIds = (idx: number) =>
      idx === -1
        ? []
        : [...new Set(allLines.slice(1).map((cols) => (cols[idx] || "").trim()).filter((v) => v !== ""))];
    const csvSalesOrderItemIds = collectIds(idxSalesOrderItemId);
    const existingSalesOrderItemIds = await this.repo.findExistingSalesOrderItemIds(csvSalesOrderItemIds);
    const missingSalesOrderItemIds = csvSalesOrderItemIds.filter((v) => !existingSalesOrderItemIds.has(v));
    if (missingSalesOrderItemIds.length > 0) {
      throw new BadRequestError(
        `salesOrderItemIdに存在しない受注明細IDがあります: ${missingSalesOrderItemIds.slice(0, 5).join(", ")}`,
      );
    }
    const csvPurchaseRequestItemIds = collectIds(idxPurchaseRequestItemId);
    const existingPurchaseRequestItemIds =
      await this.repo.findExistingPurchaseRequestItemIds(csvPurchaseRequestItemIds);
    const missingPurchaseRequestItemIds = csvPurchaseRequestItemIds.filter(
      (v) => !existingPurchaseRequestItemIds.has(v),
    );
    if (missingPurchaseRequestItemIds.length > 0) {
      throw new BadRequestError(
        `purchaseRequestItemIdに存在しない購買申請明細IDがあります: ${missingPurchaseRequestItemIds.slice(0, 5).join(", ")}`,
      );
    }

    // TSK-023: 承認機能が有効な間は、伝票は下書きで取り込む。既存の行は下書きのものだけ上書きでき、
    // それ以外があれば行ごとの誤りを返し、1件も書き込まない(書き込みの前に既存の状態をまとめて読む)
    const approvalEnabled = await isPurchaseOrderWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    if (approvalEnabled) {
      const csvRows = allLines.slice(1).flatMap((cols, index) => {
        const id = cols.length > idxId && cols[idxId] ? cols[idxId].trim() : "";
        return id && id !== "id" ? [{ rowNo: index + 2, key: id }] : [];
      });
      const existingStatusByKey = new Map<string, string | null>();
      for (const row of await this.repo.findOrderStatusesByIds(csvRows.map((r) => r.key))) {
        existingStatusByKey.set(row.id, row.status);
      }
      const errors = collectCsvOverwriteErrors({
        rows: csvRows,
        existingStatusByKey,
        overwritableStatuses: ["DRAFT"],
        label: "発注",
      });
      if (errors.length > 0) throw new BadRequestError(errors.join("\n"));
    }

    // 取引先は必須(保存と同じ)。空の取引先の発注を作らないよう、1件も書き込む前に行ごとの誤りにまとめて返す(全件か無しか)
    // 状態・日付の誤りも同じ一覧に並べる(行番号はファイル上の行。ヘッダーは1行目)
    const lineNos = csvImportLineNumbers(text);
    const rowErrors: string[] = [];
    allLines.slice(1).forEach((cols, index) => {
      const id = readCsvCell(cols, idxId);
      if (!id || id === "id") return;
      if (!readCsvCell(cols, idxPartnerId)) rowErrors.push(`${lineNos[index + 1]}行目: 取引先を選択してください`);
      rowErrors.push(
        ...csvDocumentHeaderErrors({
          rowNo: lineNos[index + 1],
          status: readCsvCell(cols, idxStatus),
          dates: [{ columnName: "orderDate", raw: readCsvCell(cols, idxOrderDate) }],
        }),
      );
    });
    if (rowErrors.length > 0) throw new BadRequestError(rowErrors.join("\n"));

    let count = 0;
    const clearedIds = new Set<string>();
    // 発注IDごとの明細の並び順。CSVの行順をそのままsortOrderへ反映する
    // (findOrderItemsがsortOrder昇順で読むため、0固定だと複数明細の並びが不定になる)
    const nextSortOrderByOrderId = new Map<string, number>();

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    // 仕入・入庫などから明細を参照されている発注は、明細を入れ替えない(消すとFK制約で取込全体が失敗するため)
    const itemsLockedOrderIds = new Set<string>();
    // TSK-016: 既存の明細・明細の参照・明細ID(lineId)の使い先は、伝票ごと・行ごとではなく最初にまとめて読む
    // (D1 を使う回数を行数によらず一定にする。書き込みは今までどおり最後の1回の batch)
    const csvCellOf = (cols: string[], idx: number) => (idx === -1 || idx >= cols.length ? "" : (cols[idx] || "").trim());
    const csvDocumentIds = [...new Set(allLines.slice(1).map((cols) => csvCellOf(cols, idxId)).filter((v) => v !== ""))];
    const existingItemsByDocumentId = new Map<string, Awaited<ReturnType<typeof this.repo.findOrderItemsByOrderIds>>>();
    for (const item of await this.repo.findOrderItemsByOrderIds(csvDocumentIds)) {
      const key = item.orderId as string;
      existingItemsByDocumentId.set(key, [...(existingItemsByDocumentId.get(key) ?? []), item]);
    }
    const referencedItemIds = await this.repo.findDownstreamReferencedItemIds(
      [...existingItemsByDocumentId.values()].flat().map((item) => item.id),
    );
    const documentIdOfLineId = await this.repo.findOrderIdsOfItems(
      allLines.slice(1).map((cols) => csvCellOf(cols, idxLineId)).filter((v) => v !== ""),
    );
    const checkLineId = createLineIdChecker("発注", async (lineId) => documentIdOfLineId.get(lineId) ?? null);
    for (const cols of allLines.slice(1)) {
      if (cols.length <= idxId || !cols[idxId]) continue;
      const id = cols[idxId].trim();
      if (!id || id === "id") continue;

      const getCellVal = (idx: number) => readCsvCell(cols, idx);

      if (!clearedIds.has(id)) {
        const existingItems = existingItemsByDocumentId.get(id) ?? [];
        if (existingItems.some((item) => referencedItemIds.has(item.id))) {
          itemsLockedOrderIds.add(id);
        } else {
          await tx.repo.deleteOrderItems(id);
        }
        clearedIds.add(id);

        const rawTotal = getCellVal(idxTotalAmount);
        const rawTax = getCellVal(idxTaxAmount);
        const rawStatus = getCellVal(idxStatus);
        const rawOrderDate = getCellVal(idxOrderDate);

        await tx.repo.upsertOrderFromCsv({
          id,
          requestId: getCellVal(idxRequestId),
          partnerId: getCellVal(idxPartnerId),
          title: getCellVal(idxTitle),
          orderDate: readCsvDocumentDate(rawOrderDate, "orderDate") ?? new Date(`${todayJst()}T00:00:00Z`),
          // TSK-023: 承認機能が有効な間は、CSV の状態を使わず下書きで取り込む
          status: approvalEnabled ? "DRAFT" : (readCsvDocumentCode(rawStatus, CSV_DOCUMENT_STATUSES)?.value ?? "DRAFT"),
          projectId: getCellVal(idxProjectId),
          totalAmount: rawTotal ? Number(rawTotal) : 0,
          taxAmount: rawTax ? Number(rawTax) : 0,
          memo: getCellVal(idxMemo),
          companyName: getCellVal(idxCompanyName),
          companyDepartment: getCellVal(idxCompanyDepartment),
          companyAddress: getCellVal(idxCompanyAddress),
          companyTel: getCellVal(idxCompanyTel),
          companyFax: getCellVal(idxCompanyFax),
          deliveryDate: getCellVal(idxDeliveryDate),
          deliveryPlace: getCellVal(idxDeliveryPlace),
          deliveryPlaceAddress: getCellVal(idxDeliveryPlaceAddress),
          paymentTerms: getCellVal(idxPaymentTerms),
          purchasePersonEmployeeNumber: getCellVal(idxPurchasePerson) || opId,
          inputPersonEmployeeNumber: getCellVal(idxInputPerson) || opId,
          // REQ-030 手順7: 前払済は前払の支払の支払消込で自動で付けるため、CSV の isPaid の列は取り込まない(出力はする)
          isPaid: false,
          transactionType: parseCsvTransactionType(getCellVal(idxTransactionType), id),
          paidAt: null,
          createdBy: opId,
          createdAt: new Date(),
          updatedBy: opId,
          updatedAt: new Date(),
        });
      }

      const itemId = getCellVal(idxItemId);
      const itemName = getCellVal(idxItemName);
      if ((itemId || itemName) && !itemsLockedOrderIds.has(id)) {
        const lineId = getCellVal(idxLineId);
        await checkLineId(lineId, id);
        const rawQty = getCellVal(idxQuantity);
        const rawPrice = getCellVal(idxUnitPrice);
        const rawInputType = getCellVal(idxInputType);

        const sortOrder = nextSortOrderByOrderId.get(id) ?? 0;
        nextSortOrderByOrderId.set(id, sortOrder + 1);

        await tx.repo.insertOrderItem(
          buildPurchaseOrderItemInsertRow(
            {
              lineId,
              itemId: itemId || "",
              itemName,
              inputType: rawInputType === "DIRECT" ? "DIRECT" : "MASTER",
              quantity: parseCsvQuantity(rawQty, 1),
              unitPrice: rawPrice ? Number(rawPrice) : 0,
              unitCode: getCellVal(idxUnitCode),
              taxCategoryCode: getCellVal(idxTaxCategoryCode),
              memo: getCellVal(idxItemMemo),
              requestedDeliveryDate: normalizeCsvDate(
                getCellVal(idxRequestedDeliveryDate),
                "requestedDeliveryDate",
              ),
              // REQ-020: 回答納期が空で、受注とつながらない明細は、希望納期を回答納期に入れる(画面と同じ規則)
              answeredDeliveryDate:
                normalizeCsvDate(getCellVal(idxAnsweredDeliveryDate), "answeredDeliveryDate") ??
                (getCellVal(idxSalesOrderItemId)
                  ? null
                  : normalizeCsvDate(getCellVal(idxRequestedDeliveryDate), "requestedDeliveryDate")),
              salesOrderItemId: getCellVal(idxSalesOrderItemId),
              purchaseRequestItemId: getCellVal(idxPurchaseRequestItemId),
            },
            id,
            sortOrder,
          ),
        );
      }
      count++;
    }
    await tx.commit();

    this.scope.recordAudit("BULK_IMPORT_PURCHASE_ORDERS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
    });

    if (approvalEnabled) {
      return { success: true, message: csvApprovalImportMessage(clearedIds.size, "draft") };
    }
    return {
      success: true,
      message: `CSVから ${clearedIds.size} 件の発注データ(総明細行数: ${count}行)をインポート・完全同期しました`,
    };
  }
}
