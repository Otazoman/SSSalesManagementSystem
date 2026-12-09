import { formatJstDate, todayJst } from "shared/date/jst-date";
import { syncAdvanceFromBilling } from "../../../platform/documents/advance-settlement";
import { BillingRepository } from "./billing.repository";
import { RESOURCE_KEY } from "./billing-constants";
import { withBom, buildCsvContent, csvField } from "../../../platform/csv/csv-writer";
import {
  parseCsvImportLines,
  createCsvColumnFinder,
  readCsvCell,
  csvImportLineNumbers,
  collectCsvDocumentsMissingField,
  csvSkippedDocumentsNotice,
  appendCsvNotice,
} from "../../../platform/csv/csv-import-table";
import { assertReconRowsAreNew, parseReconCells, reconKey, type ReconLimit, type ReconRow } from "../../../platform/csv/reconciliation-rows";
import { BadRequestError } from "../../../platform/http/http-error";
import { isBillingWorkflowGloballyEnabled, isCashReceiptWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import {
  CSV_BILLING_PAYMENT_STATUSES,
  csvDocumentHeaderErrors,
  readCsvDocumentCode,
  readCsvDocumentDate,
} from "../../../platform/csv/csv-document-header";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { reconciliationStatusOf } from "../../../platform/reconciliation/reconciliation-status";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item8 Phase4: quote-csv.service.tsと同じ方針。billing_headers+billing_items(1行1明細の
// フラット形式)、および payment_receipts(手動消込結果の一括登録用)の別CSVを担当する
export class BillingCsvService {
  private repo: BillingRepository;
  private scope: RequestScope;

  constructor(repo: BillingRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async exportCsv() {
    const rawData = await this.repo.findExportHeadersWithItems();

    this.scope.recordAudit("EXPORT_BILLING_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rawData.length,
    });

    const headers = [
      "id",
      "title",
      "partnerId",
      "billingDate",
      "mode",
      "periodStart",
      "periodEnd",
      "status",
      "totalAmount",
      "taxAmount",
      "reconciledAmount",
      "reconciliationStatus",
      "memo",
      "salesInvoiceId",
      "itemAmount",
      "itemTaxAmount",
    ];

    const rows = rawData.map((row) => {
      const h = row.billing_headers;
      const item = row.billing_items;

      const fmtDate = (d: unknown) => (d ? formatJstDate(new Date(d as string)) : "");

      return [
        csvField(`${h.id}`),
        csvField(h.title),
        csvField(`${h.partnerId}`),
        csvField(`${fmtDate(h.billingDate)}`),
        csvField(`${h.mode}`),
        csvField(`${fmtDate(h.periodStart)}`),
        csvField(`${fmtDate(h.periodEnd)}`),
        csvField(`${h.status}`),
        h.totalAmount ?? 0,
        h.taxAmount ?? 0,
        h.reconciledAmount ?? 0,
        csvField(`${h.reconciliationStatus}`),
        csvField(h.memo),
        csvField(item?.salesInvoiceId),
        item?.amount ?? 0,
        item?.taxAmount ?? 0,
      ].join(",");
    });

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkImportCsv(file: File) {
    // TSK-023: 承認機能が有効な間は、CSV の状態によらず下書き(DRAFT)で取り込む。既存の請求は下書きの時だけ上書きできる
    const approvalEnabled = await isBillingWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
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
    const idxBillingDate = getIdx(["billingdate", "billing_date"]);
    const idxMode = getIdx(["mode"]);
    const idxPeriodStart = getIdx(["periodstart", "period_start"]);
    const idxPeriodEnd = getIdx(["periodend", "period_end"]);
    const idxStatus = getIdx(["status"]);
    const idxTotalAmount = getIdx(["totalamount", "total_amount"]);
    const idxTaxAmount = getIdx(["taxamount", "tax_amount"]);
    const idxReconciledAmount = getIdx(["reconciledamount", "reconciled_amount"]);
    const idxReconciliationStatus = getIdx(["reconciliationstatus", "reconciliation_status"]);
    const idxMemo = getIdx(["memo"]);
    const idxSalesInvoiceId = getIdx(["salesinvoiceid", "sales_invoice_id"]);
    const idxItemAmount = getIdx(["itemamount", "item_amount"]);
    const idxItemTaxAmount = getIdx(["itemtaxamount", "item_tax_amount"]);

    let count = 0;
    const clearedHeaderIds = new Set<string>();
    const headerSortOrders = new Map<string, number>();
    // 取引先が空の行を含む請求は、その請求の行を全て飛ばして報告する(ファイルの行番号つき)
    const lineNos = csvImportLineNumbers(text);
    const blankPartnerDocs = collectCsvDocumentsMissingField(
      allLines.slice(1).map((cols, i) => ({
        id: readCsvCell(cols, idxId) ?? "",
        missing: readCsvCell(cols, idxPartnerId) === null,
        lineNo: lineNos[i + 1],
      })),
    );

    // 状態・日付の誤りは、書き込む前に全行をまとめて確かめる(1行でも誤りがあれば何も書かない。誤りは行番号つきで全部並べる)
    const headerErrors = allLines.slice(1).flatMap((cols, i) => {
      const id = readCsvCell(cols, idxId);
      if (!id || id === "id") return [];
      return csvDocumentHeaderErrors({
        rowNo: lineNos[i + 1],
        status: readCsvCell(cols, idxStatus),
        allowedStatuses: CSV_BILLING_PAYMENT_STATUSES,
        dates: [
          { columnName: "billingDate", raw: readCsvCell(cols, idxBillingDate) },
          { columnName: "periodStart", raw: readCsvCell(cols, idxPeriodStart) },
          { columnName: "periodEnd", raw: readCsvCell(cols, idxPeriodEnd) },
        ],
      });
    });
    if (headerErrors.length > 0) throw new BadRequestError(headerErrors.join("\n"));

    // TSK-023: 承認機能が有効な間は、書き込む前に全行を確かめる(下書き以外の既存の請求が1行でもあれば1件も書かない)。
    // 行の対象は下の取込の行と同じ条件で選ぶ
    if (approvalEnabled) {
      const overwriteRows = allLines.slice(1).flatMap((cols, i) => {
        const key = readCsvCell(cols, idxId);
        return key && key !== "id" && !blankPartnerDocs.has(key) ? [{ rowNo: i + 2, key }] : [];
      });
      const existingHeaders = await fetchInChunks(
        [...new Set(overwriteRows.map((r) => r.key))],
        (chunk) => this.repo.findHeadersByIds(chunk),
      );
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: overwriteRows,
        existingStatusByKey: new Map(existingHeaders.map((h) => [h.id, h.status])),
        overwritableStatuses: ["DRAFT"],
        label: "請求",
      });
      if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
    }
    // TSK-016: 書き込みは記録だけして、最後に1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const cols of allLines.slice(1)) {
      if (cols.length <= idxId || !cols[idxId]) continue;
      const id = cols[idxId].trim();
      const partnerId =
        idxPartnerId !== -1 && cols[idxPartnerId] ? cols[idxPartnerId].trim() : "";
      if (!id || id === "id" || !partnerId || blankPartnerDocs.has(id)) continue;

      const getCellVal = (idx: number) => readCsvCell(cols, idx);

      if (!clearedHeaderIds.has(id)) {
        await tx.repo.deleteItemsByHeaderId(id);
        clearedHeaderIds.add(id);
        headerSortOrders.set(id, 0);

        const rawBillingDate = getCellVal(idxBillingDate);
        const rawMode = getCellVal(idxMode);
        const rawStatus = getCellVal(idxStatus);
        const rawTotal = getCellVal(idxTotalAmount);
        const rawTax = getCellVal(idxTaxAmount);
        const rawReconciled = getCellVal(idxReconciledAmount);

        await tx.repo.upsertHeaderFromCsv({
          id,
          title: getCellVal(idxTitle),
          partnerId,
          billingDate: readCsvDocumentDate(rawBillingDate, "billingDate") ?? new Date(`${todayJst()}T00:00:00Z`),
          mode: rawMode || "PER_TRANSACTION",
          periodStart: readCsvDocumentDate(getCellVal(idxPeriodStart), "periodStart"),
          periodEnd: readCsvDocumentDate(getCellVal(idxPeriodEnd), "periodEnd"),
          status: approvalEnabled ? "DRAFT" : (readCsvDocumentCode(rawStatus, CSV_BILLING_PAYMENT_STATUSES)?.value ?? "DRAFT"),
          totalAmount: rawTotal ? Number(rawTotal) : 0,
          taxAmount: rawTax ? Number(rawTax) : 0,
          reconciledAmount: rawReconciled ? Number(rawReconciled) : 0,
          reconciliationStatus: getCellVal(idxReconciliationStatus) || "UNRECONCILED",
          invoicePdfR2Path: null,
          memo: getCellVal(idxMemo),
          createdBy: opId,
          createdAt: new Date(),
          updatedBy: opId,
          updatedAt: new Date(),
        });
      }

      const salesInvoiceId = getCellVal(idxSalesInvoiceId);
      if (salesInvoiceId) {
        const currentSortOrder = headerSortOrders.get(id) || 0;
        await tx.repo.insertItem({
          id: crypto.randomUUID(),
          billingHeaderId: id,
          salesInvoiceId,
          amount: getCellVal(idxItemAmount) ? Number(getCellVal(idxItemAmount)) : 0,
          taxAmount: getCellVal(idxItemTaxAmount) ? Number(getCellVal(idxItemTaxAmount)) : 0,
          sortOrder: currentSortOrder,
        });
        headerSortOrders.set(id, currentSortOrder + 1);
      }
      count++;
    }
    await tx.commit();

    this.scope.recordAudit("BULK_IMPORT_BILLING_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
    });

    const partnerNotice = csvSkippedDocumentsNotice("取引先が空", blankPartnerDocs);
    return {
      success: true,
      message: appendCsvNotice(
        approvalEnabled
          ? csvApprovalImportMessage(clearedHeaderIds.size, "draft")
          : `CSVから ${clearedHeaderIds.size} 件の請求データ(総明細行数: ${count}行)をインポート・完全同期しました`,
        partnerNotice,
      ),
    };
  }

  async exportPaymentReceiptsCsv() {
    const rows = await this.repo.findExportPaymentReceipts();

    this.scope.recordAudit("EXPORT_PAYMENT_RECEIPTS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rows.length,
    });

    const headers = [
      "id",
      "billingHeaderId",
      "receivedDate",
      "amount",
      "method",
      "memo",
      "reconciledById",
      "reconciledAt",
    ];

    const csvRows = rows.map((r) => {
      return [
        csvField(`${r.id}`),
        csvField(`${r.billingHeaderId}`),
        csvField(`${formatJstDate(new Date(r.receivedDate))}`),
        r.amount ?? 0,
        csvField(`${r.method}`),
        csvField(r.memo),
        csvField(`${r.reconciledById}`),
        csvField(`${formatJstDate(new Date(r.reconciledAt))}`),
      ].join(",");
    });

    return withBom(buildCsvContent(headers, csvRows));
  }

  async bulkImportPaymentReceiptsCsv(file: File) {
    // REQ-018: 承認機能が ON の時は、CSV からは取り込まない(1行ごとに申請を作ると、DB の問い合わせ回数の上限に当たるため)
    if (await isCashReceiptWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS)) {
      throw new BadRequestError("入金の承認機能が有効なため、CSV からは取り込めません。画面から1件ずつ記録して承認を申請してください");
    }
    const opId = await this.scope.operatorId();
    const text = await file.text();

    const allLines = parseCsvImportLines(text);
    if (!allLines) {
      return { success: true, message: "同期する有効なデータがありませんでした" };
    }

    const getIdx = createCsvColumnFinder(allLines[0]);

    const idxBillingHeaderId = getIdx(["billingheaderid", "billing_header_id"]);
    const idxReceivedDate = getIdx(["receiveddate", "received_date"]);
    const idxAmount = getIdx(["amount"]);
    const idxMethod = getIdx(["method"]);
    const idxMemo = getIdx(["memo"]);

    // 全行を書き込み前に検証する(存在しない請求・不正な日付/金額・既存や重複した入金はエラーで1件も登録しない)
    const parseErrors: string[] = [];
    const rows: ReconRow[] = [];
    allLines.slice(1).forEach((cols, index) => {
      if (cols.length <= idxBillingHeaderId || !cols[idxBillingHeaderId]) return;
      const headerId = cols[idxBillingHeaderId].trim();
      if (!headerId || headerId === "billingheaderid") return;

      const getCellVal = (idx: number) => readCsvCell(cols, idx);
      const row = parseReconCells(
        {
          line: index + 2,
          headerId,
          date: getCellVal(idxReceivedDate),
          amount: getCellVal(idxAmount),
          method: getCellVal(idxMethod),
          memo: getCellVal(idxMemo),
        },
        "BANK_TRANSFER",
        parseErrors,
      );
      if (row) rows.push(row);
    });

    // TSK-016: 請求と既存の入金は、請求ごとではなく最初にまとめて読む(D1 を使う回数を件数によらず一定にする)
    const csvHeaderIds = [...new Set(rows.map((r) => r.headerId))];
    const headerById = new Map((await fetchInChunks(csvHeaderIds, (chunk) => this.repo.findHeadersByIds(chunk))).map((h) => [h.id, h]));
    const receiptsByHeaderId = new Map<string, Awaited<ReturnType<BillingRepository["findPaymentReceiptsByHeaderIds"]>>>();
    for (const receipt of await this.repo.findPaymentReceiptsByHeaderIds(csvHeaderIds)) {
      const list = receiptsByHeaderId.get(receipt.billingHeaderId) ?? [];
      list.push(receipt);
      receiptsByHeaderId.set(receipt.billingHeaderId, list);
    }

    const existingHeaderIds = new Set<string>();
    const existingKeys = new Set<string>();
    const limits = new Map<string, ReconLimit>();
    for (const id of csvHeaderIds) {
      const header = headerById.get(id);
      if (!header) continue;
      existingHeaderIds.add(id);
      // REQ-018: 差し戻された行は数えない(消込額・重複の確認とも)
      const existing = (receiptsByHeaderId.get(id) ?? []).filter((r) => r.approvalStatus !== "REMANDED");
      limits.set(id, {
        totalAmount: header.totalAmount,
        reconciledAmount: existing.reduce((sum, r) => sum + r.amount, 0),
        blockedReason: ["DRAFT", "PENDING_APPROVAL", "APPROVED"].includes(header.status) ? "未発行(下書き・承認前)のため入金を記録できません。請求書を発行してから取り込んでください" : undefined,
      });
      for (const r of existing) {
        existingKeys.add(
          reconKey({ headerId: id, date: new Date(r.receivedDate), amount: r.amount, method: r.method, memo: r.memo ?? null }),
        );
      }
    }
    assertReconRowsAreNew(rows, parseErrors, existingHeaderIds, existingKeys, "入金", "請求", limits);

    let count = 0;
    const affectedHeaderIds = new Set<string>();
    // TSK-016: 書き込み(入金の登録と請求の消込額の更新)は記録だけして、最後に1回の batch で書き込む
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    const importedAmountByHeaderId = new Map<string, number>();
    for (const row of rows) {
      importedAmountByHeaderId.set(row.headerId, (importedAmountByHeaderId.get(row.headerId) ?? 0) + row.amount);
      await tx.repo.insertPaymentReceipt({
        id: crypto.randomUUID(),
        billingHeaderId: row.headerId,
        receivedDate: row.date,
        amount: row.amount,
        method: row.method,
        memo: row.memo,
        reconciledById: opId,
        reconciledAt: new Date(),
      });
      affectedHeaderIds.add(row.headerId);
      count++;
    }

    // REQ-030 手順4a: 返金の合計は、取り込んだ請求の分をまとめて1回で読む(件数によらず D1 を使う回数を一定にする。TSK-016)
    const refundedByHeaderId = await this.repo.sumRefundedAmountsByHeaderIds([...affectedHeaderIds]);
    for (const billingHeaderId of affectedHeaderIds) {
      const header = headerById.get(billingHeaderId);
      if (!header) continue;
      // 消込額は承認済みの入金(+差額)の合計から返金を引いたもの(sumReconciledAmount と同じ)。取り込んだ入金は承認済みで登録される(承認機能が OFF の時だけ取り込める)
      const reconciledAmount =
        (receiptsByHeaderId.get(billingHeaderId) ?? [])
          .filter((r) => r.approvalStatus === "APPROVED")
          .reduce((sum, r) => sum + r.amount + (r.adjustmentAmount ?? 0), 0) +
        (importedAmountByHeaderId.get(billingHeaderId) ?? 0) -
        (refundedByHeaderId.get(billingHeaderId) ?? 0);
      const reconciliationStatus = reconciliationStatusOf(reconciledAmount, header.totalAmount);
      await tx.repo.updateHeader(billingHeaderId, {
        reconciledAmount,
        reconciliationStatus,
        updatedBy: opId,
        updatedAt: new Date(),
      });
    }

    await tx.commit();
    // REQ-030 手順7: 取り込んだ入金で前受請求の消込が変わったら、元の受注の前受済を付け直す(前受請求の分だけ)
    for (const billingHeaderId of affectedHeaderIds) {
      if (headerById.get(billingHeaderId)?.billingType === "ADVANCE") await syncAdvanceFromBilling(this.scope.env.DB, billingHeaderId);
    }

    this.scope.recordAudit("BULK_IMPORT_PAYMENT_RECEIPTS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
    });

    return {
      success: true,
      message: `CSVから ${count} 件の入金消込データをインポートしました`,
    };
  }
}
