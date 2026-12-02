import { syncAdvanceFromPayment } from "../../../platform/documents/advance-settlement";
import { paymentApprovalBlockReason } from "./payment-approval.service";
import { isPaymentWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { PaymentRepository } from "./payment.repository";
import { RESOURCE_KEY } from "./payment-constants";
import { withBom, buildCsvContent, csvField } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { assertReconRowsAreNew, parseReconCells, reconKey, type ReconLimit, type ReconRow } from "../../../platform/csv/reconciliation-rows";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { BadRequestError } from "../../../platform/http/http-error";
import { isPaymentDisbursementWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { reconciliationStatusOf } from "../../../platform/reconciliation/reconciliation-status";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import type { AppContext } from "../../../platform/http/app-context";

// Item10 Phase5: billing-csv.service.tsと同じ方針。payment_headers+payment_header_items
// (1行1明細のフラット形式)、および payment_disbursements(手動消込結果の一括登録用)の
// 別CSVを担当する
export class PaymentCsvService {
  private repo: PaymentRepository;

  constructor(repo: PaymentRepository) {
    this.repo = repo;
  }

  async exportCsv(c: AppContext) {
    const rawData = await this.repo.findExportHeadersWithItems();

    c.executionCtx.waitUntil(
      logAuditEvent(c, "EXPORT_PAYMENT_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
        recordCount: rawData.length,
      }),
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

      const fmtDate = (d: unknown) => (d ? new Date(d as string).toISOString().split("T")[0] : "");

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

  async bulkImportCsv(c: AppContext, file: File) {
    // TSK-023: 承認機能が有効な間は、CSV からは取り込まない(状態を CSV の値のまま取り込むと、承認を通らずに確定できるため。
    // 画面も取込のボタンを押せなくしている。在庫の取込(TSK-016)と同じ)
    if (await isPaymentWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)) {
      throw new BadRequestError("支払の承認機能が有効なため、CSV からは取り込めません。画面から1件ずつ登録して承認を申請してください");
    }
    const opId = await this.repo.getFallbackOperatorId(c);
    const text = await file.text();

    const allLines = parseCsv(text);
    if (allLines.length <= 1) {
      return { success: true, message: "同期する有効なデータがありませんでした" };
    }

    const headers = allLines[0].map((h) => h.toLowerCase().trim());
    const getIdx = (keys: string[]) =>
      headers.findIndex((h) => keys.map((k) => k.toLowerCase()).includes(h));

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

    // REQ-026: 支払の承認が ON の時は、承認申請中・承認済みの支払を CSV で書き換えない(1件も書き込む前に断る)
    const paymentApprovalEnabled = await isPaymentWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    const existingStatusById = new Map<string, string>();
    if (paymentApprovalEnabled) {
      const csvIds = [
        ...new Set(
          allLines
            .slice(1)
            .map((cols) => (cols.length > idxId && cols[idxId] ? cols[idxId].trim() : ""))
            .filter((id) => id && id !== "id"),
        ),
      ];
      for (const header of await fetchInChunks(csvIds, (chunk) => this.repo.findHeadersByIds(chunk))) {
        existingStatusById.set(header.id, header.status);
      }
      const locked = [...existingStatusById].filter(([, status]) => status !== "DRAFT").map(([id]) => id);
      if (locked.length > 0) {
        throw new BadRequestError(
          `支払の承認機能が有効なため、承認申請中・承認済みの支払は CSV で変更できません(${locked.slice(0, 3).join(", ")}${locked.length > 3 ? " ほか" : ""})`,
        );
      }
    }

    let count = 0;
    const clearedHeaderIds = new Set<string>();
    const headerSortOrders = new Map<string, number>();

    // TSK-016: 書き込みは記録だけして、最後に1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const tx = recordWritesForBatch(this.repo);
    for (const cols of allLines.slice(1)) {
      if (cols.length <= idxId || !cols[idxId]) continue;
      const id = cols[idxId].trim();
      const partnerId =
        idxPartnerId !== -1 && cols[idxPartnerId] ? cols[idxPartnerId].trim() : "";
      if (!id || id === "id" || !partnerId) continue;

      const getCellVal = (idx: number) => {
        if (idx === -1 || idx >= cols.length) return null;
        const trimmed = cols[idx].trim();
        return trimmed === "" ? null : trimmed;
      };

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
          paymentDate: rawPaymentDate ? new Date(rawPaymentDate) : new Date(),
          mode: rawMode || "PER_TRANSACTION",
          periodStart: getCellVal(idxPeriodStart) ? new Date(getCellVal(idxPeriodStart)!) : null,
          periodEnd: getCellVal(idxPeriodEnd) ? new Date(getCellVal(idxPeriodEnd)!) : null,
          // REQ-026: 支払の承認が ON の時は、CSV で状態を変えない(新しい支払は下書き。承認は申請で行う)
          status: paymentApprovalEnabled ? (existingStatusById.get(id) ?? "DRAFT") : rawStatus || "DRAFT",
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
    await tx.commit();

    c.executionCtx.waitUntil(
      logAuditEvent(c, "BULK_IMPORT_PAYMENT_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
        processedCount: count,
      }),
    );

    return {
      success: true,
      message: `CSVから ${clearedHeaderIds.size} 件の支払データ(総明細行数: ${count}行)をインポート・完全同期しました`,
    };
  }

  async exportDisbursementsCsv(c: AppContext) {
    const rows = await this.repo.findExportDisbursements();

    c.executionCtx.waitUntil(
      logAuditEvent(c, "EXPORT_PAYMENT_DISBURSEMENTS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
        recordCount: rows.length,
      }),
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
        csvField(`${new Date(r.paidDate).toISOString().split("T")[0]}`),
        r.amount ?? 0,
        csvField(`${r.method}`),
        csvField(r.memo),
        csvField(`${r.reconciledById}`),
        csvField(`${new Date(r.reconciledAt).toISOString().split("T")[0]}`),
      ].join(",");
    });

    return withBom(buildCsvContent(headers, csvRows));
  }

  async bulkImportDisbursementsCsv(c: AppContext, file: File) {
    // REQ-018: 承認機能が ON の時は、CSV からは取り込まない(1行ごとに申請を作ると、DB の問い合わせ回数の上限に当たるため)
    if (await isPaymentDisbursementWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)) {
      throw new BadRequestError("支払消込の承認機能が有効なため、CSV からは取り込めません。画面から1件ずつ記録して承認を申請してください");
    }
    const opId = await this.repo.getFallbackOperatorId(c);
    const text = await file.text();

    const allLines = parseCsv(text);
    if (allLines.length <= 1) {
      return { success: true, message: "同期する有効なデータがありませんでした" };
    }

    const headers = allLines[0].map((h) => h.toLowerCase().trim());
    const getIdx = (keys: string[]) =>
      headers.findIndex((h) => keys.map((k) => k.toLowerCase()).includes(h));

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

      const getCellVal = (idx: number) => {
        if (idx === -1 || idx >= cols.length) return null;
        const trimmed = cols[idx].trim();
        return trimmed === "" ? null : trimmed;
      };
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
      const blocked = await paymentApprovalBlockReason(c, header, "支払消込を取り込");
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
    const tx = recordWritesForBatch(this.repo);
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
      if (headerById.get(paymentHeaderId)?.paymentType === "ADVANCE") await syncAdvanceFromPayment(c.env.DB, paymentHeaderId);
    }

    c.executionCtx.waitUntil(
      logAuditEvent(c, "BULK_IMPORT_PAYMENT_DISBURSEMENTS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
        processedCount: count,
      }),
    );

    return {
      success: true,
      message: `CSVから ${count} 件の支払消込データをインポートしました`,
    };
  }
}
