import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import { auditColumns, insertEach, jst, seedAnalyticsMasters } from "../common/analytics-test-fixtures";

/**
 * 発注の分析の固定データ。期間は 2026-04-01〜2026-06-30 で検証する(前年は 2025-04-01〜2025-06-30)。
 * 発注の明細には金額の列が無いため、金額は数量 × 単価で求める。
 *
 * 期間内の承認済みの発注: PO-1(1,600円・数量12、担当者 EMP001)、PO-2(600円・5、EMP001)、PO-3(500円・1、担当者なし)、
 *   PO-7(200円・1、6/30)、PO-9(100円・2、4/1 0時、EMP002)
 *   → 合計 3,000円・数量21・発注 5 件
 * 数えない: 下書き PO-4、承認待ち PO-5、削除承認待ち PO-10、期間外 PO-6(7/1)・PO-8(3/31 23時台)、前年 PO-old
 */
export async function seedPurchaseOrdersFixtures(db: AppDb): Promise<void> {
  await seedAnalyticsMasters(db);

  await insertEach(db, schema.orders, [
    { id: "PO-1", partnerId: "P-1", orderDate: jst("2026-05-10T00:00:00"), status: "APPROVED", purchasePersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "PO-2", partnerId: "P-1", orderDate: jst("2026-05-20T00:00:00"), status: "APPROVED", purchasePersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "PO-3", partnerId: "P-2", orderDate: jst("2026-06-01T00:00:00"), status: "APPROVED", ...auditColumns },
    { id: "PO-4", partnerId: "P-2", orderDate: jst("2026-05-02T00:00:00"), status: "DRAFT", ...auditColumns },
    { id: "PO-5", partnerId: "P-2", orderDate: jst("2026-05-03T00:00:00"), status: "PENDING_APPROVAL", ...auditColumns },
    { id: "PO-6", partnerId: "P-1", orderDate: jst("2026-07-01T00:00:00"), status: "APPROVED", ...auditColumns },
    { id: "PO-7", partnerId: "P-1", orderDate: jst("2026-06-30T00:00:00"), status: "APPROVED", purchasePersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "PO-8", partnerId: "P-2", orderDate: jst("2026-03-31T23:59:59"), status: "APPROVED", ...auditColumns },
    { id: "PO-9", partnerId: "P-2", orderDate: jst("2026-04-01T00:00:00"), status: "APPROVED", purchasePersonEmployeeNumber: "EMP002", ...auditColumns },
    { id: "PO-10", partnerId: "P-1", orderDate: jst("2026-05-30T00:00:00"), status: "PENDING_DELETION", ...auditColumns },
    { id: "PO-old", partnerId: "P-1", orderDate: jst("2025-05-10T00:00:00"), status: "APPROVED", purchasePersonEmployeeNumber: "EMP001", ...auditColumns },
  ]);
  await insertEach(db, schema.orderItems, [
    { id: "POI-1", orderId: "PO-1", itemId: "ITEM-A", itemName: "品目A", quantity: 10, unitPrice: 100 },
    { id: "POI-2", orderId: "PO-1", itemId: "ITEM-B", itemName: "品目B", quantity: 2, unitPrice: 300 },
    { id: "POI-3", orderId: "PO-2", itemId: "ITEM-A", itemName: "品目A", quantity: 5, unitPrice: 120 },
    { id: "POI-4", orderId: "PO-3", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 500 },
    { id: "POI-5", orderId: "PO-4", itemId: "ITEM-A", itemName: "品目A", quantity: 99, unitPrice: 1 },
    { id: "POI-6", orderId: "PO-5", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 9999 },
    { id: "POI-7", orderId: "PO-7", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 200 },
    { id: "POI-8", orderId: "PO-8", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 777 },
    { id: "POI-9", orderId: "PO-9", itemId: "ITEM-A", itemName: "品目A", quantity: 2, unitPrice: 50 },
    { id: "POI-10", orderId: "PO-10", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 8888 },
    { id: "POI-old", orderId: "PO-old", itemId: "ITEM-A", itemName: "品目A", quantity: 4, unitPrice: 100 },
  ]);
}
