import { formatJstDate } from "shared/date/jst-date";
import type { RequestScope } from "../../../platform/http/request-scope";
import * as v from "valibot";
import { ShipmentsRepository } from "./shipments.repository";
import { GetShipmentsQuery, createShipmentSchema } from "./shipments.schema";
import { parseCsv } from "../../../platform/csv/csv-parser";
import {
  csvApprovalImportMessage,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";
import { PartnersRepository } from "../../master/partners/partners.repository";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import {
  isShippingWorkflowGloballyEnabled,
  isShippingResultWorkflowGloballyEnabled,
} from "../../../workflow-engine/settings";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import { ShipmentsSubmitService } from "./shipments-submit.service";

// 出庫の CSV の入出力(納品予定データの出力・入出庫履歴の出力・CSV の一括登録)
export class ShipmentsCsvService {
  constructor(
    private repo: ShipmentsRepository,
    private submit: ShipmentsSubmitService,
    private scope: RequestScope,
  ) {}

  // Item6 Phase6-4: 納品予定データ(CSV)。ユーザー確定要件「出荷実績を取り込んだり、
  // 出荷済となった際に出力するデータ」に基づき、出庫が確定済み(APPROVED、実際に在庫が
  // 減算された)かつ得意先(partnerId)が設定されている場合のみオンデマンドで生成する
  // (自社倉庫の即時確定・外部倉庫実績取込・ワークフロー確定のいずれの経路でも同じDB状態から
  // 生成できるため、確定時に固定生成せず都度組み立てる設計にしている)
  async generateDeliveryScheduleCsv(id: string) {
    const header = await this.repo.findHeaderById(id);
    if (!header) throw new NotFoundError("対象の出庫が見つかりません");
    if (header.status !== "APPROVED") {
      throw new BadRequestError("出庫が確定済み(出荷済)の場合のみ納品予定データを出力できます");
    }
    if (!header.partnerId) {
      throw new BadRequestError("得意先が設定されていない出庫には納品予定データを出力できません");
    }

    const partnersRepo = new PartnersRepository(this.scope.env.DB);
    const partner = await partnersRepo.findById(header.partnerId);
    const items = await this.repo.findItemsWithPricingByHeaderId(id);

    const headers = [
      "headerId",
      "shippedDate",
      "partnerId",
      "partnerName",
      "salesOrderId",
      "itemId",
      "lotNumber",
      "quantity",
      "accountCode",
      "unitPrice",
      "amount",
    ];
    const rows = items.map((item) =>
      [
        csvField(id),
        csvField(formatJstDate(new Date(header.shippedDate))),
        csvField(header.partnerId),
        csvField(partner?.name || ""),
        csvField(header.salesOrderId || ""),
        csvField(item.itemId),
        csvField(item.lotNumber),
        csvField(item.shippedQuantity),
        csvField(item.accountCode),
        csvField(item.unitPrice ?? ""),
        csvField(item.amount ?? ""),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, rows));
  }

  // 入出庫履歴一覧のCSV出力(検索条件に一致する全件、1行1明細のフラット形式)
  async generateCsv(searchParams: GetShipmentsQuery) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rows = assertCsvRowLimit(await this.repo.findAllForCsv(searchParams));
    const headers = [
      "headerId",
      "shippedDate",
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
      "qualityStatus",
      "partnerId",
      "shipmentInstructionId",
    ];
    const csvRows = rows.map((r) =>
      [
        csvField(r.headerId),
        csvField(r.shippedDate ? formatJstDate(new Date(r.shippedDate)) : ""),
        csvField(r.status),
        csvField(r.headerMemo),
        csvField(r.createdBy),
        csvField(r.createdAt ? new Date(r.createdAt).toISOString() : ""),
        csvField(r.itemId),
        csvField(r.warehouseId),
        csvField(r.locationId),
        csvField(r.lotNumber),
        csvField(r.shippedQuantity),
        csvField(r.accountCode),
        csvField(r.qualityStatus),
        csvField(r.partnerId),
        csvField(r.shipmentInstructionId),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, csvRows));
  }

  // CSV一括登録: generateCsv()が出力した形式をそのまま再取込できるようにするため、
  // headerId列があればそれでグルーピングして複数出庫として登録する(1つのCSVエクスポートに
  // 含まれる複数件の出庫履歴を、そのまま再インポートすると同じ件数の出庫として復元される)。
  // headerId列が無い手作成CSV(単純な一括登録用)の場合は、ファイル全体を1件の出庫として扱う
  // (ヘッダー項目は先頭明細行の値を使う)。既存のcreateShipment()をそのまま呼ぶことで、
  // ロケーションからの品目自動解決・承認要否判定・在庫反映等のロジックを再利用する
  async bulkImportCsv(csvData: string) {
    // TSK-023 段階2: 承認機能が有効な間も取り込める。伝票は createShipment() が UNAPPROVED で作り、承認の申請を同じ batch で作る
    // (在庫は承認されるまで動かない)。どちらのフラグが有効かは createShipment() と同じく倉庫の種別で決まる
    const approvalOn =
      (await isShippingWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS)) ||
      (await isShippingResultWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS));
    const allRows = parseCsv(csvData);
    if (allRows.length <= 1) {
      throw new BadRequestError("CSVにデータ行が含まれていません");
    }

    const header = allRows[0].map((h) => h.trim());
    const idxHeaderId = header.indexOf("headerId");
    const idxShippedDate = header.indexOf("shippedDate");
    const idxMemo = header.indexOf("memo");
    const idxLocationId = header.indexOf("locationId");
    const idxItemId = header.indexOf("itemId");
    const idxQuantity = header.indexOf("quantity");
    const idxLotNumber = header.indexOf("lotNumber");
    const idxQualityStatus = header.indexOf("qualityStatus");
    const idxPartnerId = header.indexOf("partnerId");
    const idxShipmentInstructionId = header.indexOf("shipmentInstructionId");

    if (idxShippedDate === -1 || idxLocationId === -1 || idxItemId === -1 || idxQuantity === -1) {
      throw new BadRequestError(
        "CSVに必要な列(shippedDate, locationId, itemId, quantity)がありません",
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
        locationId: cols[idxLocationId],
        itemId: cols[idxItemId],
        quantity: Number(cols[idxQuantity]),
        lotNumber: idxLotNumber !== -1 ? cols[idxLotNumber] || null : null,
        qualityStatus: idxQualityStatus !== -1 ? cols[idxQualityStatus] || null : null,
      }));

      const input = v.parse(createShipmentSchema, {
        shippedDate: rows[0][idxShippedDate],
        memo: idxMemo !== -1 ? rows[0][idxMemo] || null : null,
        items,
        partnerId: idxPartnerId !== -1 ? rows[0][idxPartnerId] || null : null,
        shipmentInstructionId:
          idxShipmentInstructionId !== -1 ? rows[0][idxShipmentInstructionId] || null : null,
      });

      const result = await this.submit.createShipment(input, { autoApprove: false });
      importedCount += 1;
      lastHeaderId = result.headerId;
      headerIds.push(result.headerId);
    }

    // 倉庫の種別で承認を通らない伝票(承認フラグの無い倉庫)は作られた時点で承認済み。承認申請が PENDING のものを数えて、実際の結果を伝える
    const pendingCount = approvalOn
      ? (await findPendingApprovalTargetIds(this.scope.db, "inventory_stock", headerIds)).size
      : 0;
    const appliedCount = importedCount - pendingCount;
    let message = `CSVから ${importedCount} 件の出庫を登録しました`;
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
