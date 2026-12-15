import { formatJstDate, todayJst } from "shared/date/jst-date";
import { syncAdvanceFromPayment } from "../../../platform/documents/advance-settlement";
import { paymentApprovalBlockReason } from "./payment-approval.service";
import { isPaymentWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { PaymentRepository } from "./payment.repository";
import { PurchaseRecognitionRepository } from "../recognitions/purchase-recognition.repository";
import { RESOURCE_KEY } from "./payment-constants";
import type { SearchPaymentQuery } from "./payment.schema"; // PERF-14: 一覧と同じ検索条件の型
import { csvSearchConditions } from "../../../platform/csv/csv-search-conditions"; // PERF-14: 監査ログの検索条件
import { withBom, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import { parseCsvImportLines, createCsvColumnFinder, readCsvCell, csvImportLineNumbers } from "../../../platform/csv/csv-import-table";
import {
  CSV_BILLING_PAYMENT_STATUSES,
  csvDocumentHeaderErrors,
  readCsvDocumentCode,
  readCsvDocumentDate,
} from "../../../platform/csv/csv-document-header";
import { assertReconRowsAreNew, parseReconCells, reconKey, type ReconLimit, type ReconRow } from "../../../platform/csv/reconciliation-rows";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { BadRequestError } from "../../../platform/http/http-error";
import { isPaymentDisbursementWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { reconciliationStatusOf } from "../../../platform/reconciliation/reconciliation-status";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item10 Phase5: billing-csv.service.tsと同じ方針。payment_headers+payment_header_items
// (1行1明細のフラット形式)、および payment_disbursements(手動消込結果の一括登録用)の
// 別CSVを担当する
export class PaymentCsvService {
  private repo: PaymentRepository;
  private scope: RequestScope;

  constructor(repo: PaymentRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // PERF-14: 一覧と同じ検索条件(query)で絞る。条件が無ければ全件(従来どおり)
  async exportCsv(query: SearchPaymentQuery = {}) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rawData = assertCsvRowLimit(await this.repo.findExportHeadersWithItems(query));

    this.scope.recordAudit(
      "EXPORT_PAYMENT_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rawData.length,
      // PERF-14: 検索条件を監査ログに残す(一覧の searchConditions と同じ形)
      searchConditions: csvSearchConditions(query),
    },
    );

    const headers = [
      "id",
      "title",
      "partnerId",
      "paymentDate",
      "mode",
      "periodStart",
      "periodEnd",
      "status",
      "totalAmount",
      "taxAmount",
      "reconciledAmount",
      "reconciliationStatus",
      "memo",
      "purchaseRecognitionId",
      "itemAmount",
      "itemTaxAmount",
    ];

    const rows = rawData.map((row) => {
      const h = row.payment_headers;
      const item = row.payment_header_items;

      const fmtDate = (d: unknown) => (d ? formatJstDate(new Date(d as string)) : "");

      return [
        csvField(`${h.id}`),
        csvField(h.title),
        csvField(`${h.partnerId}`),
        csvField(`${fmtDate(h.paymentDate)}`),
        csvField(`${h.mode}`),
        csvField(`${fmtDate(h.periodStart)}`),
        csvField(`${fmtDate(h.periodEnd)}`),
        csvField(`${h.status}`),
        h.totalAmount ?? 0,
        h.taxAmount ?? 0,
        h.reconciledAmount ?? 0,
        csvField(`${h.reconciliationStatus}`),
        csvField(h.memo),
        csvField(item?.purchaseRecognitionId),
        item?.amount ?? 0,
        item?.taxAmount ?? 0,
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
    const idxPaymentDate = getIdx(["paymentdate", "payment_date"]);
    const idxMode = getIdx(["mode"]);
    const idxPeriodStart = getIdx(["periodstart", "period_start"]);
    const idxPeriodEnd = getIdx(["periodend", "period_end"]);
    const idxStatus = getIdx(["status"]);
    const idxTotalAmount = getIdx(["totalamount", "total_amount"]);
    const idxTaxAmount = getIdx(["taxamount", "tax_amount"]);
    const idxReconciledAmount = getIdx(["reconciledamount", "reconciled_amount"]);
    const idxReconciliationStatus = getIdx(["reconciliationstatus", "reconciliation_status"]);
    const idxMemo = getIdx(["memo"]);
    const idxPurchaseRecognitionId = getIdx(["purchaserecognitionid", "purchase_recognition_id"]);
    const idxItemAmount = getIdx(["itemamount", "item_amount"]);
    const idxItemTaxAmount = getIdx(["itemtaxamount", "item_tax_amount"]);

    // 状態・日付の誤りは、書き込む前に全行をまとめて確かめる(1行でも誤りがあれば何も書かない。誤りは行番号つきで全部並べる)
    const lineNos = csvImportLineNumbers(text);
    const headerErrors = allLines.slice(1).flatMap((cols, i) => {
      const id = readCsvCell(cols, idxId) ?? "";
      if (id === "" || id === "id") return [];
      return csvDocumentHeaderErrors({
        rowNo: lineNos[i + 1],
        status: readCsvCell(cols, idxStatus),
        allowedStatuses: CSV_BILLING_PAYMENT_STATUSES,
        dates: [
          { columnName: "paymentDate", raw: readCsvCell(cols, idxPaymentDate) },
          { columnName: "periodStart", raw: readCsvCell(cols, idxPeriodStart) },
          { columnName: "periodEnd", raw: readCsvCell(cols, idxPeriodEnd) },
        ],
      });
    });
    if (headerErrors.length > 0) throw new BadRequestError(headerErrors.join("\n"));

    // TSK-023: 承認機能が有効な間は、支払は下書きで取り込む。既存の行は下書きのものだけ上書きでき、
    // それ以外があれば行ごとの誤りを返し、1件も書き込まない(書き込みの前に既存の状態をまとめて読む)
    const approvalEnabled = await isPaymentWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    if (approvalEnabled) {
      const csvRows = allLines.slice(1).flatMap((cols, index) => {
        const id = cols.length > idxId && cols[idxId] ? cols[idxId].trim() : "";
        const partnerId = idxPartnerId !== -1 && cols[idxPartnerId] ? cols[idxPartnerId].trim() : "";
        return id && id !== "id" && partnerId ? [{ rowNo: index + 2, key: id }] : [];
      });
      const existingStatusByKey = new Map<string, string | null>();
      const csvIds = csvRows.map((r) => r.key);
      for (const header of await fetchInChunks(csvIds, (chunk) => this.repo.findHeadersByIds(chunk))) {
        existingStatusByKey.set(header.id, header.status);
      }
      const errors = collectCsvOverwriteErrors({
        rows: csvRows,
        existingStatusByKey,
        overwritableStatuses: ["DRAFT"],
        label: "支払",
      });
      if (errors.length > 0) throw new BadRequestError(errors.join("\n"));
    }

    // BUG-153: 取り込む行(書き込みの loop と同じ判定)。支払の取引先は、その支払の最初の取り込む行の値(loop と同じ)
    const importRows = allLines.slice(1).flatMap((cols, i) => {
      if (cols.length <= idxId || !cols[idxId]) return [];
      const id = cols[idxId].trim();
      const partnerId = idxPartnerId !== -1 && cols[idxPartnerId] ? cols[idxPartnerId].trim() : "";
      if (!id || id === "id" || !partnerId) return [];
      return [{ rowNo: lineNos[i + 1], paymentId: id, partnerId, recognitionId: readCsvCell(cols, idxPurchaseRecognitionId) }];
    });
    const partnerByPaymentId = new Map<string, string>();
    for (const row of importRows) {
      if (!partnerByPaymentId.has(row.paymentId)) partnerByPaymentId.set(row.paymentId, row.partnerId);
    }
    const importedPaymentIds = [...partnerByPaymentId.keys()];
    const fileRecognitionIds = [...new Set(importRows.flatMap((r) => (r.recognitionId ? [r.recognitionId] : [])))];

    // BUG-153: 仕入を支払済みにする前に、画面の支払登録と同じ確認をする(誤りは行番号つきで全部まとめて返し、1件も書かない)
    // 読みは件数によらず一定回数にする(IN 句は分割して読む)
    const recognitionById = new Map((await this.repo.findPurchaseRecognitionsByIds(fileRecognitionIds)).map((r) => [r.id, r]));
    const linksByRecognitionId = new Map<string, { paymentHeaderId: string }[]>();
    for (const link of await this.repo.findItemsByPurchaseRecognitionIds(fileRecognitionIds)) {
      if (!link.purchaseRecognitionId) continue;
      const list = linksByRecognitionId.get(link.purchaseRecognitionId) ?? [];
      list.push({ paymentHeaderId: link.paymentHeaderId });
      linksByRecognitionId.set(link.purchaseRecognitionId, list);
    }
    const recognitionErrors: string[] = [];
    const firstRowByRecognitionId = new Map<string, number>();
    for (const row of importRows) {
      const recId = row.recognitionId;
      if (!recId) continue;
      const firstRowNo = firstRowByRecognitionId.get(recId);
      if (firstRowNo === undefined) {
        firstRowByRecognitionId.set(recId, row.rowNo);
      } else {
        recognitionErrors.push(`${row.rowNo}行目: 仕入[${recId}]は${firstRowNo}行目と重複しています(同じ仕入は1回だけ指定してください)`);
      }
      const rec = recognitionById.get(recId);
      if (!rec) {
        recognitionErrors.push(`${row.rowNo}行目: 仕入[${recId}]が見つかりません`);
        continue;
      }
      if (rec.status !== "APPROVED") {
        recognitionErrors.push(`${row.rowNo}行目: 仕入[${recId}]は承認済みではないため支払対象にできません`);
      }
      if (rec.partnerId !== partnerByPaymentId.get(row.paymentId)) {
        recognitionErrors.push(`${row.rowNo}行目: 仕入[${recId}]の取引先が指定の支払先と一致しません`);
      }
      // 取り込む支払の外(この CSV に無い支払)に既に入っている仕入は、二重に支払えないので誤り(支払済みかどうかによらない)
      const otherLink = (linksByRecognitionId.get(recId) ?? []).find((l) => !partnerByPaymentId.has(l.paymentHeaderId));
      if (otherLink) {
        recognitionErrors.push(`${row.rowNo}行目: 仕入[${recId}]は支払[${otherLink.paymentHeaderId}]に既に入っているため支払対象にできません`);
      }
    }
    if (recognitionErrors.length > 0) throw new BadRequestError(recognitionErrors.join("\n"));

    // BUG-153: 取り込んで未払から支払済みにする仕入 / 上書きで支払から外れて未払に戻す仕入(この CSV に無く、取り込む支払のほかのどの支払にも入っていないもの)
    const toClaim = fileRecognitionIds.filter((id) => recognitionById.get(id)?.paymentStatus === "UNPAID");
    const fileRecognitionSet = new Set(fileRecognitionIds);
    const previouslyLinked = await this.repo.findItemsByHeaderIds(importedPaymentIds);
    const releaseCandidates = [
      ...new Set(
        previouslyLinked.flatMap((item) =>
          item.purchaseRecognitionId && !fileRecognitionSet.has(item.purchaseRecognitionId) ? [item.purchaseRecognitionId] : [],
        ),
      ),
    ];
    const importedPaymentIdSet = new Set(importedPaymentIds);
    const linkedOutsideFile = new Set(
      (await this.repo.findItemsByPurchaseRecognitionIds(releaseCandidates))
        .filter((item) => item.purchaseRecognitionId && !importedPaymentIdSet.has(item.paymentHeaderId))
        .map((item) => item.purchaseRecognitionId),
    );
    const released = releaseCandidates.filter((id) => !linkedOutsideFile.has(id));

    let count = 0;
    const clearedHeaderIds = new Set<string>();
    const headerSortOrders = new Map<string, number>();

    // TSK-016: 書き込みは記録だけして、最後に1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const cols of allLines.slice(1)) {
      if (cols.length <= idxId || !cols[idxId]) continue;
      const id = cols[idxId].trim();
      const partnerId =
        idxPartnerId !== -1 && cols[idxPartnerId] ? cols[idxPartnerId].trim() : "";
      if (!id || id === "id" || !partnerId) continue;

      const getCellVal = (idx: number) => readCsvCell(cols, idx);

      if (!clearedHeaderIds.has(id)) {
        await tx.repo.deleteItemsByHeaderId(id);
        clearedHeaderIds.add(id);
        headerSortOrders.set(id, 0);

        const rawPaymentDate = getCellVal(idxPaymentDate);
        const rawMode = getCellVal(idxMode);
        const rawStatus = getCellVal(idxStatus);
        const rawTotal = getCellVal(idxTotalAmount);
        const rawTax = getCellVal(idxTaxAmount);
        const rawReconciled = getCellVal(idxReconciledAmount);

        await tx.repo.upsertHeaderFromCsv({
          id,
          title: getCellVal(idxTitle),
          partnerId,
          paymentDate: readCsvDocumentDate(rawPaymentDate, "paymentDate") ?? new Date(`${todayJst()}T00:00:00Z`),
          mode: rawMode || "PER_TRANSACTION",
          periodStart: readCsvDocumentDate(getCellVal(idxPeriodStart), "periodStart"),
          periodEnd: readCsvDocumentDate(getCellVal(idxPeriodEnd), "periodEnd"),
          // TSK-023 / REQ-026: 承認機能が有効な間は、CSV の状態を使わず下書きで取り込む(承認は申請で行う)
          status: approvalEnabled ? "DRAFT" : (readCsvDocumentCode(rawStatus, CSV_BILLING_PAYMENT_STATUSES)?.value ?? "DRAFT"),
          totalAmount: rawTotal ? Number(rawTotal) : 0,
          taxAmount: rawTax ? Number(rawTax) : 0,
          reconciledAmount: rawReconciled ? Number(rawReconciled) : 0,
          reconciliationStatus: getCellVal(idxReconciliationStatus) || "UNRECONCILED",
          memo: getCellVal(idxMemo),
          createdBy: opId,
          createdAt: new Date(),
          updatedBy: opId,
          updatedAt: new Date(),
        });
      }

      const purchaseRecognitionId = getCellVal(idxPurchaseRecognitionId);
      if (purchaseRecognitionId) {
        const currentSortOrder = headerSortOrders.get(id) || 0;
        await tx.repo.insertItem({
          id: crypto.randomUUID(),
          paymentHeaderId: id,
          purchaseRecognitionId,
          amount: getCellVal(idxItemAmount) ? Number(getCellVal(idxItemAmount)) : 0,
          taxAmount: getCellVal(idxItemTaxAmount) ? Number(getCellVal(idxItemTaxAmount)) : 0,
          sortOrder: currentSortOrder,
        });
        headerSortOrders.set(id, currentSortOrder + 1);
      }
      count++;
    }
    // BUG-153: この取込で支払から外れた仕入を未払に戻す(同じ batch で書く)
    await tx.repo.markRecognitionsAsUnpaid(released);

    // BUG-153: 取り込む仕入を未払から支払済みへ確保する(支払登録と同じ。確保できなければ何も書かない)
    // 確保は事前の確認の後に別の操作が支払済みにしていないかを、確保の時点で確かめる(BUG-142 と同じ方針)
    const claimedIds = await new PurchaseRecognitionRepository(this.scope.env.DB).claimUnpaidRecognitions(toClaim);
    if (claimedIds.length < toClaim.length) {
      // 支払が作られなかったのに仕入だけ支払済みで取り残されないよう、確保した仕入を未払へ戻す
      await this.repo.markRecognitionsAsUnpaid(claimedIds);
      throw new BadRequestError(
        "対象の仕入の一部が、他の操作により既に支払済みになっています。画面を更新して再度お試しください",
      );
    }
    try {
      await tx.commit();
    } catch (err) {
      // 書き込みに失敗したら、確保した仕入を未払へ戻す
      await this.repo.markRecognitionsAsUnpaid(claimedIds);
      throw err;
    }

    this.scope.recordAudit(
      "BULK_IMPORT_PAYMENT_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
    },
    );

    if (approvalEnabled) {
      return { success: true, message: csvApprovalImportMessage(clearedHeaderIds.size, "draft") };
    }
    return {
      success: true,
      message: `CSVから ${clearedHeaderIds.size} 件の支払データ(総明細行数: ${count}行)をインポート・完全同期しました`,
    };
  }

  async exportDisbursementsCsv() {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rows = assertCsvRowLimit(await this.repo.findExportDisbursements());

    this.scope.recordAudit(
      "EXPORT_PAYMENT_DISBURSEMENTS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rows.length,
    },
    );

    const headers = [
      "id",
      "paymentHeaderId",
      "paidDate",
      "amount",
      "method",
      "memo",
      "reconciledById",
      "reconciledAt",
    ];

    const csvRows = rows.map((r) => {
      return [
        csvField(`${r.id}`),
        csvField(`${r.paymentHeaderId}`),
        csvField(`${formatJstDate(new Date(r.paidDate))}`),
        r.amount ?? 0,
        csvField(`${r.method}`),
        csvField(r.memo),
        csvField(`${r.reconciledById}`),
        csvField(`${formatJstDate(new Date(r.reconciledAt))}`),
      ].join(",");
    });

    return withBom(buildCsvContent(headers, csvRows));
  }

  async bulkImportDisbursementsCsv(file: File) {
    // REQ-018: 承認機能が ON の時は、CSV からは取り込まない(1行ごとに申請を作ると、DB の問い合わせ回数の上限に当たるため)
    if (await isPaymentDisbursementWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS)) {
      throw new BadRequestError("支払消込の承認機能が有効なため、CSV からは取り込めません。画面から1件ずつ記録して承認を申請してください");
    }
    const opId = await this.scope.operatorId();
    const text = await file.text();

    const allLines = parseCsvImportLines(text);
    if (!allLines) {
      return { success: true, message: "同期する有効なデータがありませんでした" };
    }

    const getIdx = createCsvColumnFinder(allLines[0]);

    const idxPaymentHeaderId = getIdx(["paymentheaderid", "payment_header_id"]);
    const idxPaidDate = getIdx(["paiddate", "paid_date"]);
    const idxAmount = getIdx(["amount"]);
    const idxMethod = getIdx(["method"]);
    const idxMemo = getIdx(["memo"]);

    // 全行を書き込み前に検証する(存在しない支払・不正な日付/金額・既存や重複した支払消込はエラーで1件も登録しない)
    const parseErrors: string[] = [];
    const rows: ReconRow[] = [];
    allLines.slice(1).forEach((cols, index) => {
      if (cols.length <= idxPaymentHeaderId || !cols[idxPaymentHeaderId]) return;
      const headerId = cols[idxPaymentHeaderId].trim();
      if (!headerId || headerId === "paymentheaderid") return;

      const getCellVal = (idx: number) => readCsvCell(cols, idx);
      const row = parseReconCells(
        {
          line: index + 2,
          headerId,
          date: getCellVal(idxPaidDate),
          amount: getCellVal(idxAmount),
          method: getCellVal(idxMethod),
          memo: getCellVal(idxMemo),
        },
        "BANK_TRANSFER",
        parseErrors,
      );
      if (row) rows.push(row);
    });

    // TSK-016: 支払と既存の支払消込は、支払ごとではなく最初にまとめて読む(D1 を使う回数を件数によらず一定にする)
    const csvHeaderIds = [...new Set(rows.map((r) => r.headerId))];
    const headerById = new Map((await fetchInChunks(csvHeaderIds, (chunk) => this.repo.findHeadersByIds(chunk))).map((h) => [h.id, h]));
    const disbursementsByHeaderId = new Map<string, Awaited<ReturnType<PaymentRepository["findDisbursementsByHeaderIds"]>>>();
    for (const disbursement of await this.repo.findDisbursementsByHeaderIds(csvHeaderIds)) {
      const list = disbursementsByHeaderId.get(disbursement.paymentHeaderId) ?? [];
      list.push(disbursement);
      disbursementsByHeaderId.set(disbursement.paymentHeaderId, list);
    }

    const existingHeaderIds = new Set<string>();
    const existingKeys = new Set<string>();
    const limits = new Map<string, ReconLimit>();
    for (const id of csvHeaderIds) {
      const header = headerById.get(id);
      if (!header) continue;
      // REQ-026: 支払の承認が ON の時は、承認済みの支払の消込だけ取り込む
      const blocked = await paymentApprovalBlockReason(this.scope.env, header, "支払消込を取り込");
      if (blocked) parseErrors.push(blocked);
      existingHeaderIds.add(id);
      // REQ-018: 差し戻された行は数えない(消込額・重複の確認とも)
      const existing = (disbursementsByHeaderId.get(id) ?? []).filter((r) => r.approvalStatus !== "REMANDED");
      limits.set(id, {
        totalAmount: header.totalAmount,
        reconciledAmount: existing.reduce((sum, r) => sum + r.amount, 0),
      });
      for (const r of existing) {
        existingKeys.add(
          reconKey({ headerId: id, date: new Date(r.paidDate), amount: r.amount, method: r.method, memo: r.memo ?? null }),
        );
      }
    }
    assertReconRowsAreNew(rows, parseErrors, existingHeaderIds, existingKeys, "支払消込", "支払", limits);

    let count = 0;
    const affectedHeaderIds = new Set<string>();
    // TSK-016: 書き込み(支払消込の登録と支払の消込額の更新)は記録だけして、最後に1回の batch で書き込む
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    const importedAmountByHeaderId = new Map<string, number>();
    for (const row of rows) {
      importedAmountByHeaderId.set(row.headerId, (importedAmountByHeaderId.get(row.headerId) ?? 0) + row.amount);
      await tx.repo.insertDisbursement({
        id: crypto.randomUUID(),
        paymentHeaderId: row.headerId,
        paidDate: row.date,
        amount: row.amount,
        method: row.method,
        memo: row.memo,
        reconciledById: opId,
        reconciledAt: new Date(),
      });
      affectedHeaderIds.add(row.headerId);
      count++;
    }

    // REQ-030 手順4b: 返金の合計は、取り込んだ支払の分をまとめて1回で読む(件数によらず D1 を使う回数を一定にする。TSK-016)
    const refundedByHeaderId = await this.repo.sumRefundedAmountsByHeaderIds([...affectedHeaderIds]);
    for (const paymentHeaderId of affectedHeaderIds) {
      const header = headerById.get(paymentHeaderId);
      if (!header) continue;
      // 消込額は承認済みの支払消込(+差額)の合計から返金を引いたもの(sumReconciledAmount と同じ)。取り込んだ支払消込は承認済みで登録される(列の既定値)
      const reconciledAmount =
        (disbursementsByHeaderId.get(paymentHeaderId) ?? [])
          .filter((r) => r.approvalStatus === "APPROVED")
          .reduce((sum, r) => sum + r.amount + (r.adjustmentAmount ?? 0), 0) +
        (importedAmountByHeaderId.get(paymentHeaderId) ?? 0) -
        (refundedByHeaderId.get(paymentHeaderId) ?? 0);
      const reconciliationStatus = reconciliationStatusOf(reconciledAmount, header.totalAmount);
      await tx.repo.updateHeader(paymentHeaderId, {
        reconciledAmount,
        reconciliationStatus,
        updatedBy: opId,
        updatedAt: new Date(),
      });
    }

    await tx.commit();
    // REQ-030 手順7: 取り込んだ支払消込で前払の支払の消込が変わったら、元の発注の前払済を付け直す(前払の支払の分だけ)
    for (const paymentHeaderId of affectedHeaderIds) {
      if (headerById.get(paymentHeaderId)?.paymentType === "ADVANCE") await syncAdvanceFromPayment(this.scope.env.DB, paymentHeaderId);
    }

    this.scope.recordAudit(
      "BULK_IMPORT_PAYMENT_DISBURSEMENTS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
    },
    );

    return {
      success: true,
      message: `CSVから ${count} 件の支払消込データをインポートしました`,
    };
  }
}
