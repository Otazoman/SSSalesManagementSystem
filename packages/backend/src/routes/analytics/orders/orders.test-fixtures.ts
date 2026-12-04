import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import { auditColumns, insertEach, jst, seedAnalyticsMasters } from "../common/analytics-test-fixtures";

/**
 * 受注の分析の固定データ。期間は 2026-04-01〜2026-06-30 で検証する(前年は 2025-04-01〜2025-06-30)。
 *
 * 期間内の承認済みの受注: SO-1(1,100円・数量6)、SO-2(200円・1)、SO-3(700円・2、担当者なし)、SO-6(500円・2、6/30)、SO-9(10円・1、4/1 0時)
 *   → 合計 2,510円・数量12・受注 5 件
 * 数えない: 下書き SO-4、承認待ち SO-5、削除承認待ち SO-10(いずれも金額を大きくしてある)、期間外 SO-7(7/1)・SO-8(3/31 23時台)、前年 SO-old
 */
export async function seedOrdersFixtures(db: AppDb): Promise<void> {
  await seedAnalyticsMasters(db);

  await insertEach(db, schema.salesOrders, [
    { id: "SO-1", partnerId: "P-1", orderDate: jst("2026-05-01T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "SO-2", partnerId: "P-1", orderDate: jst("2026-05-15T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "SO-3", partnerId: "P-2", orderDate: jst("2026-05-20T00:00:00"), status: "APPROVED", ...auditColumns },
    { id: "SO-4", partnerId: "P-1", orderDate: jst("2026-05-02T00:00:00"), status: "DRAFT", ...auditColumns },
    { id: "SO-5", partnerId: "P-1", orderDate: jst("2026-05-03T00:00:00"), status: "PENDING_APPROVAL", ...auditColumns },
    { id: "SO-6", partnerId: "P-1", orderDate: jst("2026-06-30T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "SO-7", partnerId: "P-1", orderDate: jst("2026-07-01T00:00:00"), status: "APPROVED", ...auditColumns },
    { id: "SO-8", partnerId: "P-2", orderDate: jst("2026-03-31T23:59:59"), status: "APPROVED", ...auditColumns },
    { id: "SO-9", partnerId: "P-2", orderDate: jst("2026-04-01T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP002", ...auditColumns },
    { id: "SO-10", partnerId: "P-2", orderDate: jst("2026-05-25T00:00:00"), status: "PENDING_DELETION", ...auditColumns },
    { id: "SO-old", partnerId: "P-1", orderDate: jst("2025-05-10T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
  ]);
  await insertEach(db, schema.salesOrderItems, [
    { id: "SOI-1", salesOrderId: "SO-1", itemId: "ITEM-A", itemName: "品目A", quantity: 4, unitPrice: 200, amount: 800 },
    { id: "SOI-2", salesOrderId: "SO-1", itemId: "ITEM-B", itemName: "品目B", quantity: 2, unitPrice: 150, amount: 300 },
    { id: "SOI-3", salesOrderId: "SO-2", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 200, amount: 200 },
    { id: "SOI-4", salesOrderId: "SO-3", itemId: null, itemName: "雑品", quantity: 1, unitPrice: 400, amount: 400 },
    { id: "SOI-5", salesOrderId: "SO-3", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 300, amount: 300 },
    { id: "SOI-6", salesOrderId: "SO-4", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 99999, amount: 99999 },
    { id: "SOI-7", salesOrderId: "SO-5", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 5000, amount: 5000 },
    { id: "SOI-8", salesOrderId: "SO-6", itemId: "ITEM-A", itemName: "品目A", quantity: 2, unitPrice: 250, amount: 500 },
    { id: "SOI-9", salesOrderId: "SO-7", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 77, amount: 77 },
    { id: "SOI-10", salesOrderId: "SO-8", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 1234, amount: 1234 },
    { id: "SOI-11", salesOrderId: "SO-9", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 10, amount: 10 },
    { id: "SOI-12", salesOrderId: "SO-10", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 9999, amount: 9999 },
    { id: "SOI-13", salesOrderId: "SO-old", itemId: "ITEM-A", itemName: "品目A", quantity: 3, unitPrice: 200, amount: 600 },
  ]);
}
