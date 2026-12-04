import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import { auditColumns, insertEach, jst } from "../common/analytics-test-fixtures";
import { MV_ACCOUNT, MV_LOCATION, seedMovementMasters } from "../movements/movements.test-fixtures";

/**
 * 入荷の分析の固定データ。期間は 2026-04-01〜2026-06-30(前年は 2025-04-01〜2025-06-30)。
 *
 * 期間内の確定(APPROVED)の入荷: R1(5/1・発注 PO-1 の担当者 EMP001・登録 EMP002・P-1・ITEM-A 10 と ITEM-B 2 を WH-A)、
 *   R2(5/15・P-2・発注なし・登録 EMP001・ITEM-A 3 を WH-B)、R3(6/30 23:59:59・発注 PO-2 の担当者 EMP002・登録 EMP001・P-1・ITEM-A 5 を WH-A)、
 *   R9(4/1 0時・P-1・発注なし・ITEM-A 1 を WH-A)、T1(5/10・倉庫の間の移動・移動元 WH-B・取引先なし・ITEM-B 4 を WH-A)、
 *   RX1(5/20・発注なし・入荷指示 RIN-1 の発注 PO-2 の担当者 EMP002・P-1・登録 EMP001・ITEM-A 6 を WH-A)、
 *   RX2(5/21・発注 PO-1 の担当者 EMP001・入荷指示 RIN-1 の発注 PO-2 より発注を優先・P-1・登録 EMP001・ITEM-A 4 を WH-A)、
 *   RN1(5/22・発注なし・指示なし・取引先なし・登録 EMP001・ITEM-A 2 を WH-A)
 *   → 数量 合計 37、伝票 8 件(取引先との入荷 31・6 件、倉庫の間の移動 4・1 件、取引先なし 2・1 件)
 * 数えない: 未承認 R4・差戻し R5・取消 R6(いずれも数量 1000)、期間外 R7(7/1 0時)・R8(3/31 23:59:59)
 * 前年: RO(2025-05-10・P-1・ITEM-A 7 を WH-A・登録 EMP001)
 */
export async function seedReceiptsFixtures(db: AppDb): Promise<void> {
  await seedMovementMasters(db);
  await insertEach(db, schema.orders, [
    { id: "PO-1", partnerId: "P-1", orderDate: jst("2026-04-20T00:00:00"), status: "APPROVED", purchasePersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "PO-2", partnerId: "P-1", orderDate: jst("2026-05-20T00:00:00"), status: "APPROVED", purchasePersonEmployeeNumber: "EMP002", ...auditColumns },
  ]);
  // 入荷指示は発注 PO-2 を指す(RX1 は発注が無く、担当者はこの指示の発注から取る)
  await insertEach(db, schema.itemReceiptInstructions, [
    { id: "RIN-1", partnerId: "P-1", warehouseId: "WH-A", instructedReceiveDate: jst("2026-05-18T00:00:00"), status: "APPROVED", orderId: "PO-2", ...auditColumns },
  ]);

  const header = (id: string, date: string, status: string, extra: Partial<typeof schema.itemReceiptHeaders.$inferInsert>) => ({
    id,
    receivedDate: jst(date),
    status,
    ...auditColumns,
    ...extra,
  });
  await insertEach(db, schema.itemReceiptHeaders, [
    header("R1", "2026-05-01T00:00:00", "APPROVED", { partnerId: "P-1", orderId: "PO-1", createdBy: "EMP002" }),
    header("R2", "2026-05-15T00:00:00", "APPROVED", { partnerId: "P-2" }),
    header("R3", "2026-06-30T23:59:59", "APPROVED", { partnerId: "P-1", orderId: "PO-2" }),
    header("R4", "2026-05-02T00:00:00", "UNAPPROVED", { partnerId: "P-1" }),
    header("R5", "2026-05-03T00:00:00", "REMANDED", { partnerId: "P-1" }),
    header("R6", "2026-05-04T00:00:00", "CANCELED", { partnerId: "P-1" }),
    header("R7", "2026-07-01T00:00:00", "APPROVED", { partnerId: "P-2" }),
    header("R8", "2026-03-31T23:59:59", "APPROVED", { partnerId: "P-2" }),
    header("R9", "2026-04-01T00:00:00", "APPROVED", { partnerId: "P-1" }),
    header("T1", "2026-05-10T00:00:00", "APPROVED", { sourceWarehouseId: "WH-B" }),
    header("RO", "2025-05-10T00:00:00", "APPROVED", { partnerId: "P-1" }),
    header("RX1", "2026-05-20T00:00:00", "APPROVED", { partnerId: "P-1", receiptInstructionId: "RIN-1" }),
    header("RX2", "2026-05-21T00:00:00", "APPROVED", { partnerId: "P-1", orderId: "PO-1", receiptInstructionId: "RIN-1" }),
    header("RN1", "2026-05-22T00:00:00", "APPROVED", {}),
  ]);

  const line = (id: string, headerId: string, itemId: string, warehouseId: string, quantity: number) => ({
    id,
    receiptHeaderId: headerId,
    itemId,
    warehouseId,
    locationId: MV_LOCATION,
    receivedQuantity: quantity,
    accountCode: MV_ACCOUNT,
  });
  await insertEach(db, schema.itemReceiptItems, [
    line("RI-1", "R1", "ITEM-A", "WH-A", 10),
    line("RI-2", "R1", "ITEM-B", "WH-A", 2),
    line("RI-3", "R2", "ITEM-A", "WH-B", 3),
    line("RI-4", "R3", "ITEM-A", "WH-A", 5),
    line("RI-5", "R4", "ITEM-A", "WH-A", 1000),
    line("RI-6", "R5", "ITEM-A", "WH-A", 1000),
    line("RI-7", "R6", "ITEM-A", "WH-A", 1000),
    line("RI-8", "R7", "ITEM-A", "WH-A", 100),
    line("RI-9", "R8", "ITEM-A", "WH-A", 100),
    line("RI-10", "R9", "ITEM-A", "WH-A", 1),
    line("RI-11", "T1", "ITEM-B", "WH-A", 4),
    line("RI-12", "RO", "ITEM-A", "WH-A", 7),
    line("RI-13", "RX1", "ITEM-A", "WH-A", 6),
    line("RI-14", "RX2", "ITEM-A", "WH-A", 4),
    line("RI-15", "RN1", "ITEM-A", "WH-A", 2),
  ]);
}
