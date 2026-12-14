import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import { auditColumns, insertEach, jst, seedAnalyticsMasters } from "../common/analytics-test-fixtures";

/**
 * 購買申請の分析の固定データ。期間は 2026-04-01〜2026-06-30 で検証する(前年は 2025-04-01〜2025-06-30)。
 * 日付は申請日(登録日時 created_at)。担当者は申請者、部門は申請部署(DEP1 = 営業1部、DEP2 = 購買部)。
 * 品目の明細は、品目名(item_name)を持たない master の行(ITEM-A・ITEM-B の名前は品目マスタから取る)。
 *
 * 期間内の承認済みの購買申請: PR-1(1,100円・数量6)、PR-2(200円・1、申請者は DEP1 だが申請部署は DEP2)、
 *   PR-3(700円・2、取引先なし)、PR-7(500円・2、6/30)、PR-10(10円・1、4/1 0時)
 *   → 合計 2,510円・数量12・購買申請 5 件
 * 数えない: 下書き PR-4、承認待ち PR-5、削除承認待ち PR-6(いずれも金額を大きくしてある)、期間外 PR-8(7/1)・PR-9(3/31 23時台)、前年 PR-old
 */
export async function seedPurchaseRequestsFixtures(db: AppDb): Promise<void> {
  await seedAnalyticsMasters(db);
  await db.insert(schema.departments).values({
    surrogateId: "DEP2",
    id: "D2",
    name: "購買部",
    validFrom: new Date("2020-01-01T00:00:00Z"),
    ...auditColumns,
  });

  await insertEach(db, schema.purchaseRequests, [
    { id: "PR-1", title: "申請1", partnerId: "P-1", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "APPROVED", totalAmount: 1100, ...auditColumns, createdAt: jst("2026-05-01T00:00:00") },
    { id: "PR-2", title: "申請2", partnerId: "P-1", applicantId: "EMP001", departmentSurrogateId: "DEP2", status: "APPROVED", totalAmount: 200, ...auditColumns, createdAt: jst("2026-05-15T00:00:00") },
    { id: "PR-3", title: "申請3", partnerId: null, applicantId: "EMP002", departmentSurrogateId: "DEP2", status: "APPROVED", totalAmount: 700, ...auditColumns, createdAt: jst("2026-05-20T00:00:00") },
    { id: "PR-4", title: "申請4", partnerId: "P-1", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "DRAFT", totalAmount: 99999, ...auditColumns, createdAt: jst("2026-05-02T00:00:00") },
    { id: "PR-5", title: "申請5", partnerId: "P-1", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "PENDING_APPROVAL", totalAmount: 5000, ...auditColumns, createdAt: jst("2026-05-03T00:00:00") },
    { id: "PR-6", title: "申請6", partnerId: "P-2", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "PENDING_DELETION", totalAmount: 9999, ...auditColumns, createdAt: jst("2026-05-25T00:00:00") },
    { id: "PR-7", title: "申請7", partnerId: "P-1", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "APPROVED", totalAmount: 500, ...auditColumns, createdAt: jst("2026-06-30T00:00:00") },
    { id: "PR-8", title: "申請8", partnerId: "P-1", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "APPROVED", totalAmount: 77, ...auditColumns, createdAt: jst("2026-07-01T00:00:00") },
    { id: "PR-9", title: "申請9", partnerId: "P-2", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "APPROVED", totalAmount: 1234, ...auditColumns, createdAt: jst("2026-03-31T23:59:59") },
    { id: "PR-10", title: "申請10", partnerId: "P-2", applicantId: "EMP002", departmentSurrogateId: "DEP1", status: "APPROVED", totalAmount: 10, ...auditColumns, createdAt: jst("2026-04-01T00:00:00") },
    { id: "PR-old", title: "前年の申請", partnerId: "P-1", applicantId: "EMP001", departmentSurrogateId: "DEP1", status: "APPROVED", totalAmount: 600, ...auditColumns, createdAt: jst("2025-05-10T00:00:00") },
  ]);
  await insertEach(db, schema.purchaseRequestItems, [
    { id: "PRI-1", requestId: "PR-1", itemId: "ITEM-A", quantity: 4, estimatedUnitPrice: 200 },
    { id: "PRI-2", requestId: "PR-1", itemId: "ITEM-B", quantity: 2, estimatedUnitPrice: 150 },
    { id: "PRI-3", requestId: "PR-2", itemId: "ITEM-A", quantity: 1, estimatedUnitPrice: 200 },
    { id: "PRI-4", requestId: "PR-3", itemId: null, itemName: "雑品", quantity: 1, estimatedUnitPrice: 400 },
    { id: "PRI-5", requestId: "PR-3", itemId: "ITEM-B", quantity: 1, estimatedUnitPrice: 300 },
    { id: "PRI-6", requestId: "PR-4", itemId: "ITEM-A", quantity: 1, estimatedUnitPrice: 99999 },
    { id: "PRI-7", requestId: "PR-5", itemId: "ITEM-A", quantity: 1, estimatedUnitPrice: 5000 },
    { id: "PRI-8", requestId: "PR-6", itemId: "ITEM-B", quantity: 1, estimatedUnitPrice: 9999 },
    { id: "PRI-9", requestId: "PR-7", itemId: "ITEM-A", quantity: 2, estimatedUnitPrice: 250 },
    { id: "PRI-10", requestId: "PR-8", itemId: "ITEM-A", quantity: 1, estimatedUnitPrice: 77 },
    { id: "PRI-11", requestId: "PR-9", itemId: "ITEM-A", quantity: 1, estimatedUnitPrice: 1234 },
    { id: "PRI-12", requestId: "PR-10", itemId: "ITEM-A", quantity: 1, estimatedUnitPrice: 10 },
    { id: "PRI-13", requestId: "PR-old", itemId: "ITEM-A", quantity: 3, estimatedUnitPrice: 200 },
  ]);
}
