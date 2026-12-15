import { formatJstDate, todayJst } from "shared/date/jst-date";
import { createLineIdChecker } from "../../../platform/csv/line-id";
import { QuoteRepository } from "./quote.repository";
import { RESOURCE_KEY } from "./quote-constants";
import type { SearchQuotesQuery } from "./quote.schema"; // PERF-14: 一覧と同じ検索条件の型
import { csvSearchConditions } from "../../../platform/csv/csv-search-conditions"; // PERF-14: 監査ログの検索条件
import { buildQuoteItemInsertRow } from "./quote-item-mapper";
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
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import {
  CSV_DOCUMENT_STATUSES,
  csvDocumentHeaderErrors,
  readCsvDocumentCode,
  readCsvDocumentDate,
} from "../../../platform/csv/csv-document-header";
import { parseCsvQuantity } from "../../../platform/quantity/quantity";
import { BadRequestError } from "../../../platform/http/http-error";
import { isQuoteWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item4-f: quote.service.tsから分割。CSVエクスポート・インポートを担当
export class QuoteCsvService {
  private repo: QuoteRepository;
  private scope: RequestScope;

  constructor(repo: QuoteRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 2. CSV エクスポート
  // PERF-14: 一覧と同じ検索条件(query)で絞る。条件が無ければ全件(従来どおり)
  async exportCsv(query: SearchQuotesQuery = {}) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rawData = assertCsvRowLimit(await this.repo.findExportQuotesWithDetails(query));

    this.scope.recordAudit("EXPORT_QUOTES_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rawData.length,
      // PERF-14: 検索条件を監査ログに残す(一覧の searchConditions と同じ形)
      searchConditions: csvSearchConditions(query),
    });

    const headers = [
      "id",
      "title",
      "partnerId", // customerId -> partnerId
      "companyDepartment",
      "quoteDate",
      "validUntil",
      "status",
      "totalAmount",
      "taxAmount",
      "memo",
      "terms",
      "updatedBy",
      "inputPersonEmployeeNumber",
      // REQ-015: 失注日・失注理由(出力だけ。取込では読まない)
      "lostDate",
      "lostReason",
      // 明細ID。受注のCSV(sourceQuoteItemId)から見積明細を指すために使う。取り込み直しても同じIDになる
      "lineId",
      "itemId",
      "itemName",
      "inputType",
      "quantity",
      "unitPrice",
      "unitCode",
      "taxCategoryCode",
      "itemMemo",
    ];

    const rows = rawData.map((row) => {
      const q = row.quotes;
      const item = row.quote_items;

      const qDate = q.quoteDate
        ? formatJstDate(new Date(q.quoteDate))
        : "";
      const vUntil = q.validUntil
        ? formatJstDate(new Date(q.validUntil))
        : "";
      const itemIdVal = item?.itemId || "";
      // Item4-d: 以前はitemIdの文字列プレフィックス("PROD"始まり)推測で判定しており、
      // 実際の商品コード体系と合わず常にDIRECT扱いになる不具合があった。保存済みの値を
      // そのまま使う(この修正より前に保存された行はinputType未設定のため空欄になる)
      const inputTypeVal = item?.inputType || "";
      // Item4-d: CSVの"updatedBy"列は実際には「自社担当者」を表す(監査用のupdatedByとは別)。
      // 列名はCSVフォーマット互換のため維持し、値のみsalesPersonEmployeeNumberに修正
      const employeeNoVal = q.salesPersonEmployeeNumber || "";
      const inputPersonVal = q.inputPersonEmployeeNumber || "";

      return [
        csvField(`${q.id}`),
        csvField(q.title),
        csvField(`${q.partnerId}`), // q.customerId -> q.partnerId
        csvField(q.companyDepartment),
        csvField(`${qDate}`),
        csvField(`${vUntil}`),
        csvField(`${q.status}`),
        q.totalAmount ?? 0,
        q.taxAmount ?? 0,
        csvField(q.memo),
        csvField(q.terms),
        csvField(employeeNoVal),
        csvField(inputPersonVal),
        csvField(q.lostDate),
        csvField(q.lostReason),
        csvField(item?.id),
        csvField(`${itemIdVal}`),
        csvField(item?.itemName),
        csvField(inputTypeVal),
        item?.quantity ?? 0,
        item?.unitPrice ?? 0,
        csvField(item?.unitCode),
        csvField(item?.taxCategoryCode),
        csvField(item?.memo),
      ].join(",");
    });

    return withBom(buildCsvContent(headers, rows));
  }

  // 3. CSV インポート
  async bulkImportCsv(file: File) {
    // TSK-023: 承認機能が有効な間は、CSV の状態によらず下書き(DRAFT)で取り込む。既存の見積は下書きの時だけ上書きできる
    const approvalEnabled = await isQuoteWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    const opId = await this.scope.operatorId();
    const text = await file.text();

    const allLines = parseCsvImportLines(text);
    if (!allLines) {
      return {
        success: true,
        message: "同期する有効なデータがありませんでした",
      };
    }

    const getIdx = createCsvColumnFinder(allLines[0]);

    const idxId = getIdx(["id"]);
    const idxTitle = getIdx(["title"]);
    const idxPartnerId = getIdx([
      "partnerid",
      "partner_id",
      "customerid",
      "customer_id",
    ]);
    const idxCompanyDepartment = getIdx([
      "companydepartment",
      "company_department",
      "department",
    ]);
    const idxQuoteDate = getIdx(["quotedate", "quote_date"]);
    const idxValidUntil = getIdx(["validuntil", "valid_until"]);
    const idxStatus = getIdx(["status"]);
    const idxTotalAmount = getIdx(["totalamount", "total_amount"]);
    const idxTaxAmount = getIdx(["taxamount", "tax_amount"]);
    const idxMemo = getIdx(["memo"]);
    const idxTerms = getIdx(["terms"]);
    const idxUpdatedBy = getIdx(["updatedby", "updated_by"]);
    const idxInputPerson = getIdx(["inputpersonemployeenumber", "input_person_employee_number"]);
    const idxLineId = getIdx(["lineid", "line_id"]);
    const idxItemId = getIdx(["itemid", "item_id"]);
    const idxItemName = getIdx(["itemname", "item_name"]);
    const idxInputType = getIdx(["inputtype", "input_type"]);
    const idxQuantity = getIdx(["quantity"]);
    const idxUnitPrice = getIdx(["unitprice", "unit_price"]);
    const idxUnitCode = getIdx(["unitcode", "unit_code"]);
    const idxTaxCategoryCode = getIdx(["taxcategorycode", "tax_category_code"]);
    const idxItemMemo = getIdx(["itemmemo", "item_memo"]);

    let count = 0;
    const clearedQuoteIds = new Set<string>();
    // 受注から明細を参照されている見積は、明細を入れ替えない(受注との明細のつながりを保つ)
    const itemsLockedQuoteIds = new Set<string>();
    // TSK-016: 既存の明細・明細の参照・明細ID(lineId)の使い先は、伝票ごと・行ごとではなく最初にまとめて読む
    // (D1 を使う回数を行数によらず一定にする。書き込みは今までどおり最後の1回の batch)
    const csvCellOf = (cols: string[], idx: number) => (idx === -1 || idx >= cols.length ? "" : (cols[idx] || "").trim());
    const csvDocumentIds = [...new Set(allLines.slice(1).map((cols) => csvCellOf(cols, idxId)).filter((v) => v !== ""))];
    const existingItemsByDocumentId = new Map<string, Awaited<ReturnType<typeof this.repo.findQuoteItemsByQuoteIds>>>();
    for (const item of await this.repo.findQuoteItemsByQuoteIds(csvDocumentIds)) {
      const key = item.quoteId as string;
      existingItemsByDocumentId.set(key, [...(existingItemsByDocumentId.get(key) ?? []), item]);
    }
    const referencedItemIds = await this.repo.findDownstreamReferencedItemIds(
      [...existingItemsByDocumentId.values()].flat().map((item) => item.id),
    );
    const documentIdOfLineId = await this.repo.findQuoteIdsOfItems(
      allLines.slice(1).map((cols) => csvCellOf(cols, idxLineId)).filter((v) => v !== ""),
    );
    const checkLineId = createLineIdChecker("見積", async (lineId) => documentIdOfLineId.get(lineId) ?? null);
    const quoteSortOrders = new Map<string, number>();
    // 取引先が空の行を含む見積は、その見積の行を全て飛ばして報告する(ファイルの行番号つき)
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
        dates: [
          { columnName: "quoteDate", raw: readCsvCell(cols, idxQuoteDate) },
          { columnName: "validUntil", raw: readCsvCell(cols, idxValidUntil) },
        ],
      });
    });
    if (headerErrors.length > 0) throw new BadRequestError(headerErrors.join("\n"));

    // TSK-023: 承認機能が有効な間は、書き込む前に全行を確かめる(下書き以外の既存の見積が1行でもあれば1件も書かない)。
    // 行の対象は下の取込の行と同じ条件で選ぶ
    if (approvalEnabled) {
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: allLines.slice(1).flatMap((cols, i) => {
          const key = csvCellOf(cols, idxId);
          return key !== "" && key !== "id" && !blankPartnerDocs.has(key) ? [{ rowNo: i + 2, key }] : [];
        }),
        existingStatusByKey: await this.repo.findQuoteStatusesByIds(csvDocumentIds),
        overwritableStatuses: ["DRAFT"],
        label: "見積",
      });
      if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
    }

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const cols of allLines.slice(1)) {
      if (cols.length <= idxId || !cols[idxId]) continue;
      const id = cols[idxId].trim();
      const partnerId =
        idxPartnerId !== -1 && cols[idxPartnerId]
          ? cols[idxPartnerId].trim()
          : "";
      if (!id || id === "id" || !partnerId || blankPartnerDocs.has(id)) continue;

      const getCellVal = (idx: number) => readCsvCell(cols, idx);

      if (!clearedQuoteIds.has(id)) {
        const existingItems = existingItemsByDocumentId.get(id) ?? [];
        if (existingItems.some((item) => referencedItemIds.has(item.id))) {
          itemsLockedQuoteIds.add(id);
        } else {
          await tx.repo.deleteQuoteItems(
            id,
            existingItems.map((item) => item.id),
          );
        }
        clearedQuoteIds.add(id);
        quoteSortOrders.set(id, 0);

        const rawQuoteDate = getCellVal(idxQuoteDate);
        const rawValidUntil = getCellVal(idxValidUntil);
        const rawStatus = getCellVal(idxStatus);
        const rawTotal = getCellVal(idxTotalAmount);
        const rawTax = getCellVal(idxTaxAmount);

        // Item4-d: CSVの"updatedBy"列は実際には「自社担当者」を表す(監査用のupdatedByとは別)。
        // 列名はCSVフォーマット互換のため維持し、値はsalesPersonEmployeeNumberへそのまま保存する
        // (他のemployeeNumber列と同様FK検証は行わない)。createdBy/updatedByは常に
        // インポートを実行した操作者(opId)とする(Item1の全社統一方針)
        const salesPersonEmployeeNumber = getCellVal(idxUpdatedBy);
        const inputPersonEmployeeNumber = getCellVal(idxInputPerson) || opId;

        await tx.repo.upsertQuoteFromCsv({
          id,
          title: getCellVal(idxTitle),
          partnerId, // customerId -> partnerId
          companyDepartment: getCellVal(idxCompanyDepartment),
          quoteDate: readCsvDocumentDate(rawQuoteDate, "quoteDate") ?? new Date(`${todayJst()}T00:00:00Z`),
          validUntil: readCsvDocumentDate(rawValidUntil, "validUntil"),
          status: approvalEnabled ? "DRAFT" : (readCsvDocumentCode(rawStatus, CSV_DOCUMENT_STATUSES)?.value ?? "DRAFT"),
          totalAmount: rawTotal ? Number(rawTotal) : 0,
          taxAmount: rawTax ? Number(rawTax) : 0,
          memo: getCellVal(idxMemo),
          terms: getCellVal(idxTerms),
          salesPersonEmployeeNumber,
          inputPersonEmployeeNumber,
          createdBy: opId,
          createdAt: new Date(),
          updatedBy: opId,
          updatedAt: new Date(),
        });
      }

      const itemId = getCellVal(idxItemId);
      if (itemId && !itemsLockedQuoteIds.has(id)) {
        const lineId = getCellVal(idxLineId);
        await checkLineId(lineId, id);
        const currentSortOrder = quoteSortOrders.get(id) || 0;
        const rawQty = getCellVal(idxQuantity);
        const rawPrice = getCellVal(idxUnitPrice);
        const qQty = parseCsvQuantity(rawQty, 1);
        const qPrice = rawPrice ? Number(rawPrice) : 0;

        // Item4-d: MASTER/DIRECTの判定はitemIdの文字列推測ではなく、CSVのinputType列を
        // そのまま保存する(無指定時はitemsマスタに存在するIDならMASTER、それ以外はDIRECT扱い)
        const rawInputType = getCellVal(idxInputType);
        const normalizedInputType =
          rawInputType?.toUpperCase() === "MASTER" ||
          rawInputType?.toUpperCase() === "DIRECT"
            ? rawInputType.toUpperCase()
            : null;

        await tx.repo.insertQuoteItem(
          buildQuoteItemInsertRow(
            {
              lineId,
              itemId,
              itemName: getCellVal(idxItemName),
              inputType: normalizedInputType,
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

        quoteSortOrders.set(id, currentSortOrder + 1);
      }
      count++;
    }
    await tx.commit();

    this.scope.recordAudit("BULK_IMPORT_QUOTES_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
    });

    const partnerNotice = csvSkippedDocumentsNotice("取引先が空", blankPartnerDocs);
    return {
      success: true,
      message: appendCsvNotice(
        approvalEnabled
          ? csvApprovalImportMessage(clearedQuoteIds.size, "draft")
          : `CSVから ${clearedQuoteIds.size} 件の見積データ(総明細行数: ${count}行)をインポート・完全同期しました`,
        partnerNotice,
      ),
    };
  }
}
