import { formatJstDate, todayJst } from "shared/date/jst-date";
import { parseCsvTransactionType } from "../../../platform/documents/transaction-type";
import { createLineIdChecker } from "../../../platform/csv/line-id";
import { SalesOrderRepository } from "./sales-order.repository";
import { RESOURCE_KEY } from "./sales-order-constants";
import type { SearchOrdersQuery } from "./sales-order.schema"; // PERF-14: 一覧と同じ検索条件の型
import { csvSearchConditions } from "../../../platform/csv/csv-search-conditions"; // PERF-14: 監査ログの検索条件
import { buildSalesOrderItemInsertRow } from "./sales-order-item-mapper";
import { quoteNotOrderableMessage } from "./sales-order-quote-orderable";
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
import { normalizeCsvDate } from "../../../platform/csv/csv-date";
import {
  CSV_DOCUMENT_STATUSES,
  csvDocumentHeaderErrors,
  readCsvDocumentCode,
  readCsvDocumentDate,
} from "../../../platform/csv/csv-document-header";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { parseCsvQuantity, roundQuantity } from "../../../platform/quantity/quantity";
import { BadRequestError } from "../../../platform/http/http-error";
import { isSalesOrderWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item7: quote-csv.service.tsと同じ方針。sourceQuoteId/sourceQuoteItemId列を追加した以外は同型
export class SalesOrderCsvService {
  private repo: SalesOrderRepository;
  private scope: RequestScope;

  constructor(repo: SalesOrderRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // PERF-14: 一覧と同じ検索条件(query)で絞る。条件が無ければ全件(従来どおり)
  async exportCsv(query: SearchOrdersQuery = {}) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rawData = assertCsvRowLimit(await this.repo.findExportOrdersWithDetails(query));

    this.scope.recordAudit("EXPORT_SALES_ORDERS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
        recordCount: rawData.length,
        // PERF-14: 検索条件を監査ログに残す(一覧の searchConditions と同じ形)
        searchConditions: csvSearchConditions(query),
      });

    const headers = [
      "id",
      "title",
      "partnerId",
      "sourceQuoteId",
      "companyDepartment",
      "orderDate",
      "status",
      "totalAmount",
      "taxAmount",
      "memo",
      "terms",
      "updatedBy",
      "inputPersonEmployeeNumber",
      // REQ-030 手順5: 取引区分(NORMAL=通常、ADVANCE=前受)
      "transactionType",
      // 明細ID。売上のCSV(sourceOrderItemId)から受注明細を指すために使う。取り込み直しても同じIDになる
      "lineId",
      "itemId",
      "itemName",
      "sourceQuoteItemId",
      "inputType",
      "quantity",
      "unitPrice",
      "unitCode",
      "taxCategoryCode",
      "itemMemo",
      // 新規要望(2026-10-18): 明細行ごとの納期(YYYY-MM-DD)
      "itemDeliveryDate",
    ];

    const rows = rawData.map((row) => {
      const o = row.sales_orders;
      const item = row.sales_order_items;

      const oDate = o.orderDate ? formatJstDate(new Date(o.orderDate)) : "";
      const itemIdVal = item?.itemId || "";
      const inputTypeVal = item?.inputType || "";
      const employeeNoVal = o.salesPersonEmployeeNumber || "";
      const inputPersonVal = o.inputPersonEmployeeNumber || "";

      return [
        csvField(`${o.id}`),
        csvField(o.title),
        csvField(`${o.partnerId}`),
        csvField(o.sourceQuoteId),
        csvField(o.companyDepartment),
        csvField(`${oDate}`),
        csvField(`${o.status}`),
        o.totalAmount ?? 0,
        o.taxAmount ?? 0,
        csvField(o.memo),
        csvField(o.terms),
        csvField(employeeNoVal),
        csvField(inputPersonVal),
        csvField(o.transactionType),
        csvField(item?.id),
        csvField(`${itemIdVal}`),
        csvField(item?.itemName),
        csvField(item?.sourceQuoteItemId),
        csvField(inputTypeVal),
        item?.quantity ?? 0,
        item?.unitPrice ?? 0,
        csvField(item?.unitCode),
        csvField(item?.taxCategoryCode),
        csvField(item?.memo),
        csvField(item?.deliveryDate),
      ].join(",");
    });

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkImportCsv(file: File) {
    // TSK-023: 承認機能が有効な間は、CSV の状態によらず下書き(DRAFT)で取り込む。既存の受注は下書きの時だけ上書きできる
    const approvalEnabled = await isSalesOrderWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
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
    const idxSourceQuoteId = getIdx(["sourcequoteid", "source_quote_id"]);
    const idxCompanyDepartment = getIdx(["companydepartment", "company_department", "department"]);
    const idxOrderDate = getIdx(["orderdate", "order_date"]);
    const idxStatus = getIdx(["status"]);
    const idxTotalAmount = getIdx(["totalamount", "total_amount"]);
    const idxTaxAmount = getIdx(["taxamount", "tax_amount"]);
    const idxMemo = getIdx(["memo"]);
    const idxTerms = getIdx(["terms"]);
    const idxUpdatedBy = getIdx(["updatedby", "updated_by"]);
    const idxInputPerson = getIdx(["inputpersonemployeenumber", "input_person_employee_number"]);
    // REQ-030 手順5: 取引区分の列は任意(列が無ければ、新規は通常・既存は今のまま)
    const idxTransactionType = getIdx(["transactiontype", "transaction_type"]);
    const idxLineId = getIdx(["lineid", "line_id"]);
    const idxItemId = getIdx(["itemid", "item_id"]);
    const idxItemName = getIdx(["itemname", "item_name"]);
    const idxSourceQuoteItemId = getIdx(["sourcequoteitemid", "source_quote_item_id"]);
    const idxInputType = getIdx(["inputtype", "input_type"]);
    const idxQuantity = getIdx(["quantity"]);
    const idxUnitPrice = getIdx(["unitprice", "unit_price"]);
    const idxUnitCode = getIdx(["unitcode", "unit_code"]);
    const idxTaxCategoryCode = getIdx(["taxcategorycode", "tax_category_code"]);
    const idxItemMemo = getIdx(["itemmemo", "item_memo"]);
    const idxItemDeliveryDate = getIdx(["itemdeliverydate", "item_delivery_date"]);

    let count = 0;
    const clearedOrderIds = new Set<string>();
    // TSK-016: 既存の明細・明細の参照・明細ID(lineId)の使い先は、伝票ごと・行ごとではなく最初にまとめて読む
    // (D1 を使う回数を行数によらず一定にする。書き込みは今までどおり最後の1回の batch)
    const csvCellOf = (cols: string[], idx: number) => (idx === -1 || idx >= cols.length ? "" : (cols[idx] || "").trim());
    const csvDocumentIds = [...new Set(allLines.slice(1).map((cols) => csvCellOf(cols, idxId)).filter((v) => v !== ""))];
    const existingItemsByDocumentId = new Map<string, Awaited<ReturnType<typeof this.repo.findOrderItemsByOrderIds>>>();
    for (const item of await this.repo.findOrderItemsByOrderIds(csvDocumentIds)) {
      const key = item.salesOrderId as string;
      existingItemsByDocumentId.set(key, [...(existingItemsByDocumentId.get(key) ?? []), item]);
    }
    const referencedItemIds = await this.repo.findDownstreamReferencedItemIds(
      [...existingItemsByDocumentId.values()].flat().map((item) => item.id),
    );
    const documentIdOfLineId = await this.repo.findOrderIdsOfItems(
      allLines.slice(1).map((cols) => csvCellOf(cols, idxLineId)).filter((v) => v !== ""),
    );
    const reservationsByOrderItemId = new Map<string, Awaited<ReturnType<typeof this.repo.findReservationsByOrderItemIds>>>();
    for (const reservation of await this.repo.findReservationsByOrderItemIds(
      [...existingItemsByDocumentId.values()].flat().map((item) => item.id),
    )) {
      const key = reservation.salesOrderItemId;
      reservationsByOrderItemId.set(key, [...(reservationsByOrderItemId.get(key) ?? []), reservation]);
    }
    const checkLineId = createLineIdChecker("受注", async (lineId) => documentIdOfLineId.get(lineId) ?? null);
    // TSK-016: 承認済みで取り込む受注の明細のうち、在庫を引き当てる明細(サービス品目でない、品目マスタの明細)を見分けるため、サービス品目をまとめて読む
    const serviceItemIds = await this.repo.findServiceItemIds(allLines.slice(1).map((cols) => csvCellOf(cols, idxItemId)));
    const orderSortOrders = new Map<string, number>();
    // 取引先が空の行を含む受注は、その受注の行を全て飛ばして報告する(ファイルの行番号つき)
    const lineNos = csvImportLineNumbers(text);
    const blankPartnerDocs = collectCsvDocumentsMissingField(
      allLines.slice(1).map((cols, i) => ({
        id: csvCellOf(cols, idxId),
        missing: csvCellOf(cols, idxPartnerId) === "",
        lineNo: lineNos[i + 1],
      })),
    );
    // 状態・日付の誤りは、書き込む前に全行をまとめて確かめる(1行でも誤りがあれば何も書かない。誤りは行番号つきで全部並べる)
    const headerErrors = allLines.slice(1).flatMap((cols, i) => {
      const id = csvCellOf(cols, idxId);
      if (id === "" || id === "id") return [];
      return csvDocumentHeaderErrors({
        rowNo: lineNos[i + 1],
        status: readCsvCell(cols, idxStatus),
        dates: [{ columnName: "orderDate", raw: readCsvCell(cols, idxOrderDate) }],
      });
    });
    if (headerErrors.length > 0) throw new BadRequestError(headerErrors.join("\n"));

    // TSK-023: 承認機能が有効な間は、書き込む前に全行を確かめる(下書き以外の既存の受注が1行でもあれば1件も書かない)。
    // 行の対象は下の取込の行と同じ条件で選ぶ
    if (approvalEnabled) {
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: allLines.slice(1).flatMap((cols, i) => {
          const key = csvCellOf(cols, idxId);
          return key !== "" && key !== "id" && !blankPartnerDocs.has(key) ? [{ rowNo: i + 2, key }] : [];
        }),
        existingStatusByKey: await this.repo.findOrderStatusesByIds(csvDocumentIds),
        overwritableStatuses: ["DRAFT"],
        label: "受注",
      });
      if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
    }
    // BUG-155: 失注・承認済みでない見積からは受注を作れないため、書き込む前に全行分の見積をまとめて確かめる(1件でも誤りがあれば何も書かない)。
    // 見積は下の取込と同じ行から取る: 伝票ごとの最初の行のヘッダーの見積番号、品目のある行の見積明細(明細がロックされた受注の行は除く)。
    // 既に同じ見積に紐づいている受注(ヘッダーか既存の明細)は、その見積を確かめない(出力した CSV の再取込を止めないため)
    const quoteUseRows: Array<{ rowNo: number; orderId: string; headerQuoteId: string; quoteItemId: string }> = [];
    const orderIdsWithRow = new Set<string>();
    allLines.slice(1).forEach((cols, i) => {
      const id = csvCellOf(cols, idxId);
      if (id === "" || id === "id" || csvCellOf(cols, idxPartnerId) === "" || blankPartnerDocs.has(id)) return;
      const isFirstRow = !orderIdsWithRow.has(id);
      orderIdsWithRow.add(id);
      const isLocked = (existingItemsByDocumentId.get(id) ?? []).some((item) => referencedItemIds.has(item.id));
      quoteUseRows.push({
        rowNo: lineNos[i + 1],
        orderId: id,
        headerQuoteId: isFirstRow ? csvCellOf(cols, idxSourceQuoteId) : "",
        quoteItemId: csvCellOf(cols, idxItemId) !== "" && !isLocked ? csvCellOf(cols, idxSourceQuoteItemId) : "",
      });
    });
    const existingQuoteItemIds = [...existingItemsByDocumentId.values()].flat().map((item) => item.sourceQuoteItemId ?? "");
    const quoteIdOfQuoteItem = new Map(
      (await this.repo.findQuoteItemsQuoteIdsByIds([...quoteUseRows.map((row) => row.quoteItemId), ...existingQuoteItemIds])).map(
        (row) => [row.id, row.quoteId],
      ),
    );
    // 既存の受注が既に紐づいている見積(ヘッダーの見積番号・既存の明細の見積明細の見積)
    const linkedQuoteIdsByOrderId = new Map<string, Set<string>>();
    const linkQuote = (orderId: string, quoteId: string | null | undefined) => {
      if (!quoteId) return;
      linkedQuoteIdsByOrderId.set(orderId, new Set([...(linkedQuoteIdsByOrderId.get(orderId) ?? []), quoteId]));
    };
    for (const [orderId, quoteId] of await this.repo.findOrderSourceQuoteIdsByIds(csvDocumentIds)) linkQuote(orderId, quoteId);
    for (const [orderId, items] of existingItemsByDocumentId) {
      for (const item of items) linkQuote(orderId, item.sourceQuoteItemId ? quoteIdOfQuoteItem.get(item.sourceQuoteItemId) : undefined);
    }
    const quotePairs = quoteUseRows.flatMap((row) =>
      [row.headerQuoteId, quoteIdOfQuoteItem.get(row.quoteItemId) ?? ""]
        .filter((quoteId) => quoteId !== "" && !linkedQuoteIdsByOrderId.get(row.orderId)?.has(quoteId))
        .map((quoteId) => ({ rowNo: row.rowNo, orderId: row.orderId, quoteId })),
    );
    const statusByQuoteId = new Map(
      (await this.repo.findQuotesStatusByIds(quotePairs.map((pair) => pair.quoteId))).map((q) => [q.id, q.status]),
    );
    // 受注と見積の組ごとに1行(最初に出てきた行の行番号)。文言は画面の受注の作成と同じ
    const quoteErrors: string[] = [];
    const reportedPairs = new Set<string>();
    for (const pair of quotePairs) {
      const pairKey = `${pair.orderId}\n${pair.quoteId}`;
      if (reportedPairs.has(pairKey)) continue;
      reportedPairs.add(pairKey);
      const message = quoteNotOrderableMessage(pair.quoteId, statusByQuoteId.get(pair.quoteId));
      if (message) quoteErrors.push(`${pair.rowNo}行目: ${message}`);
    }
    if (quoteErrors.length > 0) throw new BadRequestError(quoteErrors.join("\n"));
    // Item7残課題2-5フォローアップ: CSVで直接status=APPROVEDを指定した受注は、通常の
    // 承認申請フロー(submitForApproval)を経由しないため、そのままでは在庫引当が一切行われず
    // 在庫不足でもバックオーダーとして検知されない不整合があった。インポート後にこの一覧を元に
    // まとめて引当処理を行うことで、APIから確定した受注と同じ挙動になるよう揃える
    const approvedOrderIds = new Set<string>();
    // 追加要望対応: 既に出荷指示/出庫/売上計上が紐づく受注は、明細を削除しようとすると
    // DB側のFK制約違反で500エラーになっていた(再インポート時のdelete→再insertパターンが
    // 実運用が進んだ受注に対して安全でなかったため)。そのような受注はヘッダーのみ更新し、
    // 既存の明細行はそのまま保持してスキップする(データ消失より安全側に倒す)
    const itemsLockedOrderIds = new Set<string>();

    // BUG-049: 取込の書き込み(明細の削除に伴う引当の解放を含む)は記録だけして、1回の batch で書き込む
    // (途中で失敗した時に、一部の受注だけ取り込まれた状態にならないように)。在庫の引き当て直しは commit の後に行う
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const cols of allLines.slice(1)) {
      if (cols.length <= idxId || !cols[idxId]) continue;
      const id = cols[idxId].trim();
      const partnerId = idxPartnerId !== -1 && cols[idxPartnerId] ? cols[idxPartnerId].trim() : "";
      if (!id || id === "id" || !partnerId || blankPartnerDocs.has(id)) continue;

      const getCellVal = (idx: number) => readCsvCell(cols, idx);

      if (!clearedOrderIds.has(id)) {
        const existingItems = existingItemsByDocumentId.get(id) ?? [];
        const isLocked = existingItems.some((item) => referencedItemIds.has(item.id));
        if (isLocked) {
          itemsLockedOrderIds.add(id);
        } else {
          await tx.repo.deleteOrderItems(id, {
            prefetched: {
              items: existingItems,
              reservations: existingItems.flatMap((item) => reservationsByOrderItemId.get(item.id) ?? []),
            },
          });
        }
        clearedOrderIds.add(id);
        orderSortOrders.set(id, 0);

        const rawOrderDate = getCellVal(idxOrderDate);
        const rawStatus = getCellVal(idxStatus);
        const rawTotal = getCellVal(idxTotalAmount);
        const rawTax = getCellVal(idxTaxAmount);
        const salesPersonEmployeeNumber = getCellVal(idxUpdatedBy);
        const inputPersonEmployeeNumber = getCellVal(idxInputPerson) || opId;
        const resolvedStatus = approvalEnabled ? "DRAFT" : (readCsvDocumentCode(rawStatus, CSV_DOCUMENT_STATUSES)?.value ?? "DRAFT");
        // 既存明細をロックした(=既に出荷/売上計上済みで在庫引当が別途成立済みの)受注は、
        // ここでの再引当処理の対象から除外する(二重引当を防ぐ)
        if (resolvedStatus === "APPROVED" && !isLocked) approvedOrderIds.add(id);

        await tx.repo.upsertOrderFromCsv({
          id,
          title: getCellVal(idxTitle),
          partnerId,
          sourceQuoteId: getCellVal(idxSourceQuoteId),
          companyDepartment: getCellVal(idxCompanyDepartment),
          orderDate: readCsvDocumentDate(rawOrderDate, "orderDate") ?? new Date(`${todayJst()}T00:00:00Z`),
          status: resolvedStatus,
          totalAmount: rawTotal ? Number(rawTotal) : 0,
          taxAmount: rawTax ? Number(rawTax) : 0,
          memo: getCellVal(idxMemo),
          terms: getCellVal(idxTerms),
          transactionType: parseCsvTransactionType(getCellVal(idxTransactionType), id),
          salesPersonEmployeeNumber,
          inputPersonEmployeeNumber,
          createdBy: opId,
          createdAt: new Date(),
          updatedBy: opId,
          updatedAt: new Date(),
        });
      }

      const itemId = getCellVal(idxItemId);
      if (itemId && !itemsLockedOrderIds.has(id)) {
        const lineId = getCellVal(idxLineId);
        await checkLineId(lineId, id);
        const currentSortOrder = orderSortOrders.get(id) || 0;
        const rawQty = getCellVal(idxQuantity);
        const rawPrice = getCellVal(idxUnitPrice);
        const oQty = parseCsvQuantity(rawQty, 1);
        const oPrice = rawPrice ? Number(rawPrice) : 0;

        const rawInputType = getCellVal(idxInputType);
        const normalizedInputType =
          rawInputType?.toUpperCase() === "MASTER" || rawInputType?.toUpperCase() === "DIRECT"
            ? rawInputType.toUpperCase()
            : null;

        const itemRow = buildSalesOrderItemInsertRow(
            {
              lineId,
              itemId,
              itemName: getCellVal(idxItemName),
              inputType: normalizedInputType,
              quantity: oQty,
              unitPrice: oPrice,
              costPrice: null,
              memo: getCellVal(idxItemMemo),
              unitCode: getCellVal(idxUnitCode),
              taxCategoryCode: getCellVal(idxTaxCategoryCode),
              sourceQuoteItemId: getCellVal(idxSourceQuoteItemId),
              deliveryDate: normalizeCsvDate(getCellVal(idxItemDeliveryDate), "itemDeliveryDate"),
            },
            id,
            currentSortOrder,
          );
        // TSK-016: 承認済みで取り込む受注は、引き当てる明細を一旦すべて引当不足(バックオーダー)として登録する。
        // 引き当ては、取込の後に画面が受注ごとに「再引当」(/:id/retry-backorder)を呼んで行う
        // (1回の取込で全ての受注を引き当てると、D1 を使う回数が明細の数だけ増えるため)。
        // CSV の明細には倉庫の内訳の指定が無いため、再引当(自動の割り当て)は、以前の取込時の引き当てと同じ結果になる
        const reservable =
          approvedOrderIds.has(id) && itemRow.inputType === "MASTER" && !!itemRow.itemId && !serviceItemIds.has(itemRow.itemId);
        await tx.repo.insertOrderItem(
          reservable ? { ...itemRow, backorderedQuantity: itemRow.quantity > 0 ? roundQuantity(itemRow.quantity) : 0 } : itemRow,
        );

        orderSortOrders.set(id, currentSortOrder + 1);
      }
      count++;
    }
    await tx.commit();


    this.scope.recordAudit("BULK_IMPORT_SALES_ORDERS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
        processedCount: count,
      });

    const lockedNote =
      itemsLockedOrderIds.size > 0
        ? `(うち${itemsLockedOrderIds.size}件は既に出荷指示/出庫実績/売上計上と紐づいているため、ヘッダー情報のみ更新し明細は変更していません: ${Array.from(itemsLockedOrderIds).join(", ")})`
        : "";

    const partnerNotice = csvSkippedDocumentsNotice("取引先が空", blankPartnerDocs);
    return {
      success: true,
      message: appendCsvNotice(
        approvalEnabled
          ? `${csvApprovalImportMessage(clearedOrderIds.size, "draft")}${lockedNote}`
          : `CSVから ${clearedOrderIds.size} 件の受注データ(総明細行数: ${count}行)をインポート・完全同期しました${lockedNote}`,
        partnerNotice,
      ),
      // TSK-016: 承認済みで取り込んだ受注(明細を入れ替えたもの)。画面は続けて、受注ごとに再引当(/:id/retry-backorder)を呼ぶ
      reservationPendingOrderIds: [...approvedOrderIds],
    };
  }
}
