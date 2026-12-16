import { formatJstDate, todayJst } from "shared/date/jst-date";
import { syncAdvanceFromBilling } from "../../../platform/documents/advance-settlement";
import { BillingRepository } from "./billing.repository";
import { SalesInvoiceRepository } from "../invoices/sales-invoice.repository";
import { RESOURCE_KEY } from "./billing-constants";
import type { SearchBillingQuery } from "./billing.schema"; // PERF-14: 一覧と同じ検索条件の型
import { csvSearchConditions } from "../../../platform/csv/csv-search-conditions"; // PERF-14: 監査ログの検索条件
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

  // PERF-14: 一覧と同じ検索条件(query)で絞る。条件が無ければ全件(従来どおり)
  async exportCsv(query: SearchBillingQuery = {}) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rawData = assertCsvRowLimit(await this.repo.findExportHeadersWithItems(query));

    this.scope.recordAudit("EXPORT_BILLING_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rawData.length,
      // PERF-14: 検索条件を監査ログに残す(一覧の searchConditions と同じ形)
      searchConditions: csvSearchConditions(query),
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
    // BUG-156: 取込の行の対象(下の書き込みの行と同じ条件)。取引先が空の行・ID の無い行は対象外
    const importTargetOf = (cols: string[]) => {
      if (cols.length <= idxId || !cols[idxId]) return null;
      const id = cols[idxId].trim();
      const partnerId = idxPartnerId !== -1 && cols[idxPartnerId] ? cols[idxPartnerId].trim() : "";
      if (!id || id === "id" || !partnerId || blankPartnerDocs.has(id)) return null;
      return { id, partnerId };
    };
    // BUG-156: 売上の取込の検証。取り込む請求ごとの取引先は、最初の取込の行の値(下の書き込みと同じ)
    const importRows = allLines.slice(1).flatMap((cols, i) => {
      const target = importTargetOf(cols);
      if (!target) return [];
      return [{ lineNo: lineNos[i + 1], billingId: target.id, partnerId: target.partnerId, salesInvoiceId: readCsvCell(cols, idxSalesInvoiceId) }];
    });
    const importedBillingIds = new Set(importRows.map((r) => r.billingId));
    const billingPartnerIds = new Map<string, string>();
    for (const r of importRows) if (!billingPartnerIds.has(r.billingId)) billingPartnerIds.set(r.billingId, r.partnerId);
    const invoiceRows = importRows.filter((r): r is typeof r & { salesInvoiceId: string } => !!r.salesInvoiceId);
    const fileInvoiceIds = [...new Set(invoiceRows.map((r) => r.salesInvoiceId))];

    const salesInvoiceRepo = new SalesInvoiceRepository(this.scope.env.DB);
    // 売上・受注・今の請求の明細は、件数によらず読む回数を一定にするため、まとめて読む(IN 句は80件ずつ)
    const invoices = await fetchInChunks(fileInvoiceIds, (chunk) => this.repo.findSalesInvoicesByIds(chunk));
    const invoiceById = new Map(invoices.map((inv) => [inv.id, inv]));
    const prepaidOrderIds = new Set(
      await fetchInChunks(
        invoices.flatMap((inv) => (inv.salesOrderId ? [inv.salesOrderId] : [])),
        async (chunk) => [...(await this.repo.findPrepaidSalesOrderIds(chunk))],
      ),
    );
    // 取り込む請求の今の明細(上書きで外れる売上を見つける)
    const itemsBefore = await this.repo.findItemsByBillingIds([...importedBillingIds]);
    const releasableInvoiceIds = itemsBefore.flatMap((item) => (item.salesInvoiceId ? [item.salesInvoiceId] : []));
    // 取り込む売上・上書きで外れうる売上が、今どの請求の明細に入っているか
    const linkedItems = await this.repo.findItemsBySalesInvoiceIds([...new Set([...fileInvoiceIds, ...releasableInvoiceIds])]);
    const billingIdsByInvoiceId = new Map<string, string[]>();
    for (const item of linkedItems) {
      if (!item.salesInvoiceId) continue;
      billingIdsByInvoiceId.set(item.salesInvoiceId, [...(billingIdsByInvoiceId.get(item.salesInvoiceId) ?? []), item.billingHeaderId]);
    }
    const billingIdsOf = (salesInvoiceId: string) => billingIdsByInvoiceId.get(salesInvoiceId) ?? [];

    // BUG-156: 売上の誤りは、書き込む前に全行を確かめて行番号つきでまとめて報告する(1行でも誤りがあれば何も書かない)
    const invoiceErrors: string[] = [];
    const firstLineBySalesInvoiceId = new Map<string, number>();
    for (const row of invoiceRows) {
      const sid = row.salesInvoiceId;
      const firstLine = firstLineBySalesInvoiceId.get(sid);
      if (firstLine === undefined) firstLineBySalesInvoiceId.set(sid, row.lineNo);
      else invoiceErrors.push(`${row.lineNo}行目: 売上[${sid}]は${firstLine}行目と重複して指定されています(同じ売上は1回だけ指定してください)`);

      const inv = invoiceById.get(sid);
      if (!inv) {
        invoiceErrors.push(`${row.lineNo}行目: 売上[${sid}]が見つかりません`);
        continue;
      }
      // BUG-127: 前受済みの受注から作った売上(SALE)は請求に載せない。ただし、同じ請求に既に入っている売上は上書きとして扱う
      if (
        inv.documentType === "SALE" &&
        inv.salesOrderId &&
        prepaidOrderIds.has(inv.salesOrderId) &&
        !billingIdsOf(sid).includes(row.billingId)
      ) {
        invoiceErrors.push(
          `${row.lineNo}行目: 売上[${sid}]は前受済みの受注[${inv.salesOrderId}]の売上のため、請求の対象にできません(前受金で充当済みです)`,
        );
      }
      if (inv.status !== "APPROVED") {
        invoiceErrors.push(`${row.lineNo}行目: 売上[${sid}]は承認済みではないため請求対象にできません`);
      }
      // 取り込む請求以外の請求に既に入っている売上は、二重請求になるため取り込めない
      const otherBillingId = billingIdsOf(sid).find((billingId) => !importedBillingIds.has(billingId));
      if (otherBillingId) {
        invoiceErrors.push(`${row.lineNo}行目: 売上[${sid}]は既に請求[${otherBillingId}]に含まれているため、請求の対象にできません`);
      }
      if (inv.partnerId !== billingPartnerIds.get(row.billingId)) {
        invoiceErrors.push(`${row.lineNo}行目: 売上[${sid}]の取引先が指定の請求先と一致しません`);
      }
    }
    if (invoiceErrors.length > 0) throw new BadRequestError(invoiceErrors.join("\n"));

    // BUG-156: 未請求の売上は、書き込みの直前に未請求→請求済みへ条件付きで確保する(commit 前)。上書きで請求から外れる売上は未請求へ戻す
    const toClaim = fileInvoiceIds.filter((sid) => invoiceById.get(sid)?.billingStatus === "UNBILLED");
    const releasedInvoiceIds = [...new Set(releasableInvoiceIds)].filter(
      (sid) => !firstLineBySalesInvoiceId.has(sid) && billingIdsOf(sid).every((billingId) => importedBillingIds.has(billingId)),
    );

    // TSK-016: 書き込みは記録だけして、最後に1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const cols of allLines.slice(1)) {
      const target = importTargetOf(cols);
      if (!target) continue;
      const { id, partnerId } = target;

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
    // BUG-156: 上書きで請求から外れた売上を未請求へ戻す(同じ batch で書き込む)
    await tx.include(salesInvoiceRepo).markInvoicesAsUnbilled(releasedInvoiceIds);
    // BUG-156: 取り込む売上のうち未請求のものを請求済みへ確保する。確保できなかった売上があれば、確保済み分を戻して失敗させる
    const claimedIds = await salesInvoiceRepo.claimUnbilledInvoices(toClaim);
    if (claimedIds.length !== toClaim.length) {
      await salesInvoiceRepo.markInvoicesAsUnbilled(claimedIds);
      throw new BadRequestError(
        "対象の売上の一部が、他の操作により既に請求済みになっています。画面を更新して再度お試しください",
      );
    }
    try {
      await tx.commit();
    } catch (err) {
      // 書き込みが失敗したのに売上だけ請求済みで取り残されないよう、確保した売上を未請求へ戻す
      await salesInvoiceRepo.markInvoicesAsUnbilled(claimedIds);
      throw err;
    }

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
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rows = assertCsvRowLimit(await this.repo.findExportPaymentReceipts());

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
