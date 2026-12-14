import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import { auditColumns, insertEach, jst, seedAnalyticsMasters } from "../common/analytics-test-fixtures";

/**
 * 見積の分析の固定データ。期間は 2026-04-01〜2026-06-30 で検証する(前年は 2025-04-01〜2025-06-30)。
 *
 * 期間内の承認済み・失注の見積: Q-1(1,100円・数量6)、Q-2 失注(200円・1)、Q-3(700円・2、担当者なし)、Q-7(500円・2、6/30)、Q-10(10円・1、4/1 0時)
 *   → 合計 2,510円・数量12・見積 5 件
 * 数えない: 下書き Q-4、承認待ち Q-5、削除承認待ち Q-6(いずれも金額を大きくしてある)、期間外 Q-8(7/1)・Q-9(3/31 23時台)、前年 Q-old
 */
export async function seedQuotesFixtures(db: AppDb): Promise<void> {
  await seedAnalyticsMasters(db);

  await insertEach(db, schema.quotes, [
    { id: "Q-1", partnerId: "P-1", quoteDate: jst("2026-05-01T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "Q-2", partnerId: "P-1", quoteDate: jst("2026-05-15T00:00:00"), status: "LOST", lostDate: "2026-06-01", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "Q-3", partnerId: "P-2", quoteDate: jst("2026-05-20T00:00:00"), status: "APPROVED", ...auditColumns },
    { id: "Q-4", partnerId: "P-1", quoteDate: jst("2026-05-02T00:00:00"), status: "DRAFT", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "Q-5", partnerId: "P-1", quoteDate: jst("2026-05-03T00:00:00"), status: "PENDING_APPROVAL", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "Q-6", partnerId: "P-2", quoteDate: jst("2026-05-25T00:00:00"), status: "PENDING_DELETION", ...auditColumns },
    { id: "Q-7", partnerId: "P-1", quoteDate: jst("2026-06-30T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "Q-8", partnerId: "P-1", quoteDate: jst("2026-07-01T00:00:00"), status: "APPROVED", ...auditColumns },
    { id: "Q-9", partnerId: "P-2", quoteDate: jst("2026-03-31T23:59:59"), status: "APPROVED", ...auditColumns },
    { id: "Q-10", partnerId: "P-2", quoteDate: jst("2026-04-01T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP002", ...auditColumns },
    { id: "Q-old", partnerId: "P-1", quoteDate: jst("2025-05-10T00:00:00"), status: "APPROVED", salesPersonEmployeeNumber: "EMP001", ...auditColumns },
  ]);
  await insertEach(db, schema.quoteItems, [
    { id: "QI-1", quoteId: "Q-1", itemId: "ITEM-A", itemName: "品目A", quantity: 4, unitPrice: 200, amount: 800 },
    { id: "QI-2", quoteId: "Q-1", itemId: "ITEM-B", itemName: "品目B", quantity: 2, unitPrice: 150, amount: 300 },
    { id: "QI-3", quoteId: "Q-2", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 200, amount: 200 },
    { id: "QI-4", quoteId: "Q-3", itemId: null, itemName: "雑品", quantity: 1, unitPrice: 400, amount: 400 },
    { id: "QI-5", quoteId: "Q-3", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 300, amount: 300 },
    { id: "QI-6", quoteId: "Q-4", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 99999, amount: 99999 },
    { id: "QI-7", quoteId: "Q-5", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 5000, amount: 5000 },
    { id: "QI-8", quoteId: "Q-6", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 9999, amount: 9999 },
    { id: "QI-9", quoteId: "Q-7", itemId: "ITEM-A", itemName: "品目A", quantity: 2, unitPrice: 250, amount: 500 },
    { id: "QI-10", quoteId: "Q-8", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 77, amount: 77 },
    { id: "QI-11", quoteId: "Q-9", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 1234, amount: 1234 },
    { id: "QI-12", quoteId: "Q-10", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 10, amount: 10 },
    { id: "QI-13", quoteId: "Q-old", itemId: "ITEM-A", itemName: "品目A", quantity: 3, unitPrice: 200, amount: 600 },
  ]);
}
