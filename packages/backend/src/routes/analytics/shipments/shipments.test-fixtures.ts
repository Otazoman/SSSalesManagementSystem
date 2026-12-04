import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import { auditColumns, insertEach, jst } from "../common/analytics-test-fixtures";
import { MV_ACCOUNT, MV_LOCATION, seedMovementMasters } from "../movements/movements.test-fixtures";

/**
 * 出荷の分析の固定データ。期間は 2026-04-01〜2026-06-30(前年は 2025-04-01〜2025-06-30)。
 *
 * 期間内の確定(APPROVED)の出荷: S1(5/1・受注 SO-1 の担当者 EMP001・登録 EMP002・P-1・ITEM-A 10 と ITEM-B 2 を WH-A)、
 *   S2(5/15・P-2・受注なし・登録 EMP001・ITEM-A 3 を WH-B)、S3(6/30 23:59:59・受注 SO-2 の担当者 EMP002・登録 EMP001・P-1・ITEM-A 5 を WH-A)、
 *   S9(4/1 0時・P-1・受注なし・ITEM-A 1 を WH-A)、TS1(5/10・倉庫の間の移動・移動先 WH-B・取引先なし・ITEM-B 4 を WH-A)、
 *   SX1(5/20・受注なし・出荷指示 SIN-1 の受注 SO-2 の担当者 EMP002・P-1・登録 EMP001・ITEM-A 6 を WH-A)、
 *   SX2(5/21・受注 SO-1 の担当者 EMP001・出荷指示 SIN-1 の受注 SO-2 より受注を優先・P-1・登録 EMP001・ITEM-A 4 を WH-A)、
 *   SN1(5/22・受注なし・指示なし・取引先なし・登録 EMP001・ITEM-A 2 を WH-A)
 *   → 数量 合計 37、伝票 8 件(取引先との出荷 31・6 件、倉庫の間の移動 4・1 件、取引先なし 2・1 件)
 * 数えない: 未承認 S4・差戻し S5・取消 S6(いずれも数量 1000)、期間外 S7(7/1 0時)・S8(3/31 23:59:59)
 * 前年: SP(2025-05-10・受注 SO-old の担当者 EMP001・P-1・ITEM-A 7 を WH-A・登録 EMP001)
 */
export async function seedShipmentsFixtures(db: AppDb): Promise<void> {
  await seedMovementMasters(db);
  await insertEach(db, schema.salesOrders, [
    { id: "SO-1", partnerId: "P-1", orderDate: jst("2026-04-20T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "SO-2", partnerId: "P-1", orderDate: jst("2026-05-20T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP002", ...auditColumns },
    { id: "SO-old", partnerId: "P-1", orderDate: jst("2025-05-01T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
  ]);
  // 出荷指示は受注 SO-2 を指す(SX1 は受注が無く、担当者はこの指示の受注から取る)
  await insertEach(db, schema.itemShipmentInstructions, [
    { id: "SIN-1", partnerId: "P-1", warehouseId: "WH-A", instructedShipDate: jst("2026-05-18T00:00:00"), status: "APPROVED", salesOrderId: "SO-2", ...auditColumns },
  ]);

  const header = (id: string, date: string, status: string, extra: Partial<typeof schema.itemShipmentHeaders.$inferInsert>) => ({
    id,
    shippedDate: jst(date),
    status,
    ...auditColumns,
    ...extra,
  });
  await insertEach(db, schema.itemShipmentHeaders, [
    header("S1", "2026-05-01T00:00:00", "APPROVED", { partnerId: "P-1", salesOrderId: "SO-1", createdBy: "EMP002" }),
    header("S2", "2026-05-15T00:00:00", "APPROVED", { partnerId: "P-2" }),
    header("S3", "2026-06-30T23:59:59", "APPROVED", { partnerId: "P-1", salesOrderId: "SO-2" }),
    header("S4", "2026-05-02T00:00:00", "UNAPPROVED", { partnerId: "P-1" }),
    header("S5", "2026-05-03T00:00:00", "REMANDED", { partnerId: "P-1" }),
    header("S6", "2026-05-04T00:00:00", "CANCELED", { partnerId: "P-1" }),
    header("S7", "2026-07-01T00:00:00", "APPROVED", { partnerId: "P-2" }),
    header("S8", "2026-03-31T23:59:59", "APPROVED", { partnerId: "P-2" }),
    header("S9", "2026-04-01T00:00:00", "APPROVED", { partnerId: "P-1" }),
    header("TS1", "2026-05-10T00:00:00", "APPROVED", { destinationWarehouseId: "WH-B" }),
    header("SP", "2025-05-10T00:00:00", "APPROVED", { partnerId: "P-1", salesOrderId: "SO-old" }),
    header("SX1", "2026-05-20T00:00:00", "APPROVED", { partnerId: "P-1", shipmentInstructionId: "SIN-1" }),
    header("SX2", "2026-05-21T00:00:00", "APPROVED", { partnerId: "P-1", salesOrderId: "SO-1", shipmentInstructionId: "SIN-1" }),
    header("SN1", "2026-05-22T00:00:00", "APPROVED", {}),
  ]);

  const line = (id: string, headerId: string, itemId: string, warehouseId: string, quantity: number) => ({
    id,
    shipmentHeaderId: headerId,
    itemId,
    warehouseId,
    locationId: MV_LOCATION,
    shippedQuantity: quantity,
    accountCode: MV_ACCOUNT,
  });
  await insertEach(db, schema.itemShipmentItems, [
    line("SI-1", "S1", "ITEM-A", "WH-A", 10),
    line("SI-2", "S1", "ITEM-B", "WH-A", 2),
    line("SI-3", "S2", "ITEM-A", "WH-B", 3),
    line("SI-4", "S3", "ITEM-A", "WH-A", 5),
    line("SI-5", "S4", "ITEM-A", "WH-A", 1000),
    line("SI-6", "S5", "ITEM-A", "WH-A", 1000),
    line("SI-7", "S6", "ITEM-A", "WH-A", 1000),
    line("SI-8", "S7", "ITEM-A", "WH-A", 100),
    line("SI-9", "S8", "ITEM-A", "WH-A", 100),
    line("SI-10", "S9", "ITEM-A", "WH-A", 1),
    line("SI-11", "TS1", "ITEM-B", "WH-A", 4),
    line("SI-12", "SP", "ITEM-A", "WH-A", 7),
    line("SI-13", "SX1", "ITEM-A", "WH-A", 6),
    line("SI-14", "SX2", "ITEM-A", "WH-A", 4),
    line("SI-15", "SN1", "ITEM-A", "WH-A", 2),
  ]);
}
