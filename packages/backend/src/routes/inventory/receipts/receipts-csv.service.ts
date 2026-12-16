import { formatJstDate } from "shared/date/jst-date";
import * as v from "valibot";
import { ReceiptsRepository } from "./receipts.repository";
import { GetReceiptsQuery, createReceiptSchema } from "./receipts.schema";
import { parseCsv } from "../../../platform/csv/csv-parser";
import {
  csvApprovalImportMessage,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";
import { BadRequestError } from "../../../platform/http/http-error";
import {
  isReceivingWorkflowGloballyEnabled,
  isReceivingResultWorkflowGloballyEnabled,
} from "../../../workflow-engine/settings";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import type { RequestScope } from "../../../platform/http/request-scope";
import { ReceiptsSubmitService } from "./receipts-submit.service";

// 入庫の CSV の入出力(入出庫履歴の出力・CSV の一括登録)
export class ReceiptsCsvService {
  constructor(
    private repo: ReceiptsRepository,
    private submit: ReceiptsSubmitService,
    private scope: RequestScope,
  ) {}

  // 入出庫履歴一覧のCSV出力(検索条件に一致する全件、1行1明細のフラット形式)
  async generateCsv(searchParams: GetReceiptsQuery) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rows = assertCsvRowLimit(await this.repo.findAllForCsv(searchParams));
    const headers = [
      "headerId",
      "receivedDate",
      "supplierInvoiceNumber",
      "status",
      "memo",
      "createdBy",
      "createdAt",
      "itemId",
      "warehouseId",
      "locationId",
      "lotNumber",
      "quantity",
      "accountCode",
      "inspectionStatus",
      "partnerId",
      "receiptInstructionId",
    ];
    const csvRows = rows.map((r) =>
      [
        csvField(r.headerId),
        csvField(r.receivedDate ? formatJstDate(new Date(r.receivedDate)) : ""),
        csvField(r.supplierInvoiceNumber),
        csvField(r.status),
        csvField(r.headerMemo),
        csvField(r.createdBy),
        csvField(r.createdAt ? new Date(r.createdAt).toISOString() : ""),
        csvField(r.itemId),
        csvField(r.warehouseId),
        csvField(r.locationId),
        csvField(r.lotNumber),
        csvField(r.receivedQuantity),
        csvField(r.accountCode),
        csvField(r.inspectionStatus),
        csvField(r.partnerId),
        csvField(r.receiptInstructionId),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, csvRows));
  }

  // CSV一括登録: generateCsv()が出力した形式をそのまま再取込できるようにするため、
  // headerId列があればそれでグルーピングして複数入庫として登録する(1つのCSVエクスポートに
  // 含まれる複数件の入庫履歴を、そのまま再インポートすると同じ件数の入庫として復元される)。
  // headerId列が無い手作成CSV(単純な一括登録用)の場合は、ファイル全体を1件の入庫として扱う
  // (ヘッダー項目は先頭明細行の値を使う)。既存のcreateReceipt()をそのまま呼ぶことで、
  // 商品/倉庫/ロケーション検証・承認要否判定・在庫反映等のロジックを再利用する
  async bulkImportCsv(csvData: string) {
    // TSK-023 段階2: 承認機能が有効な間も取り込める。伝票は createReceipt() が UNAPPROVED で作り、承認の申請を同じ batch で作る
    // (在庫は承認されるまで動かない)。どちらのフラグが有効かは createReceipt() と同じく倉庫の種別で決まる
    const approvalOn =
      (await isReceivingWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS)) ||
      (await isReceivingResultWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS));
    const allRows = parseCsv(csvData);
    if (allRows.length <= 1) {
      throw new BadRequestError("CSVにデータ行が含まれていません");
    }

    const header = allRows[0].map((h) => h.trim());
    const idxHeaderId = header.indexOf("headerId");
    const idxReceivedDate = header.indexOf("receivedDate");
    const idxSupplierInvoiceNumber = header.indexOf("supplierInvoiceNumber");
    const idxMemo = header.indexOf("memo");
    const idxItemId = header.indexOf("itemId");
    const idxWarehouseId = header.indexOf("warehouseId");
    const idxLocationId = header.indexOf("locationId");
    const idxLotNumber = header.indexOf("lotNumber");
    const idxQuantity = header.indexOf("quantity");
    const idxAccountCode = header.indexOf("accountCode");
    const idxInspectionStatus = header.indexOf("inspectionStatus");
    const idxPartnerId = header.indexOf("partnerId");
    const idxReceiptInstructionId = header.indexOf("receiptInstructionId");

    if (
      idxReceivedDate === -1 ||
      idxItemId === -1 ||
      idxWarehouseId === -1 ||
      idxLocationId === -1 ||
      idxQuantity === -1
    ) {
      throw new BadRequestError(
        "CSVに必要な列(receivedDate, itemId, warehouseId, locationId, quantity)がありません",
      );
    }

    const dataRows = allRows.slice(1);
    const groups = new Map<string, string[][]>();
    dataRows.forEach((cols, index) => {
      const groupKey = idxHeaderId !== -1 ? cols[idxHeaderId] || `__row${index}` : "__single__";
      const group = groups.get(groupKey);
      if (group) group.push(cols);
      else groups.set(groupKey, [cols]);
    });

    let importedCount = 0;
    let lastHeaderId = "";
    const headerIds: string[] = [];
    for (const rows of groups.values()) {
      const items = rows.map((cols) => ({
        itemId: cols[idxItemId],
        warehouseId: cols[idxWarehouseId],
        locationId: cols[idxLocationId],
        lotNumber: idxLotNumber !== -1 ? cols[idxLotNumber] || "NONE" : "NONE",
        quantity: Number(cols[idxQuantity]),
        accountCode: idxAccountCode !== -1 ? cols[idxAccountCode] || null : null,
        inspectionStatus:
          idxInspectionStatus !== -1 ? cols[idxInspectionStatus] || "PASSED" : "PASSED",
      }));

      const input = v.parse(createReceiptSchema, {
        receivedDate: rows[0][idxReceivedDate],
        supplierInvoiceNumber:
          idxSupplierInvoiceNumber !== -1 ? rows[0][idxSupplierInvoiceNumber] || null : null,
        memo: idxMemo !== -1 ? rows[0][idxMemo] || null : null,
        items,
        partnerId: idxPartnerId !== -1 ? rows[0][idxPartnerId] || null : null,
        receiptInstructionId:
          idxReceiptInstructionId !== -1 ? rows[0][idxReceiptInstructionId] || null : null,
      });

      const result = await this.submit.createReceipt(input, { autoApprove: false });
      importedCount += 1;
      lastHeaderId = result.headerId;
      headerIds.push(result.headerId);
    }

    // 倉庫の種別で承認を通らない伝票(承認フラグの無い倉庫)は作られた時点で承認済み。承認申請が PENDING のものを数えて、実際の結果を伝える
    const pendingCount = approvalOn
      ? (await findPendingApprovalTargetIds(this.scope.db, "inventory_stock", headerIds)).size
      : 0;
    const appliedCount = importedCount - pendingCount;
    let message = `CSVから ${importedCount} 件の入庫を登録しました`;
    if (pendingCount > 0 && appliedCount === 0) {
      message = csvApprovalImportMessage(pendingCount, "pending");
    } else if (pendingCount > 0) {
      message = `${csvApprovalImportMessage(pendingCount, "pending")} ${appliedCount}件は承認なしで反映しました。`;
    }

    return {
      success: true,
      message,
      headerId: lastHeaderId,
    };
  }
}
