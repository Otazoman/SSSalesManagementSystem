import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import { auditColumns, insertEach, jst, seedAnalyticsMasters } from "../common/analytics-test-fixtures";

/**
 * 仕入の分析の固定データ。期間は 2026-04-01〜2026-06-30 で検証する(前年は 2025-04-01〜2025-06-30)。
 * 金額は明細の金額(正の値で保存)。返品・値引・訂正は符号を付けて純額にする。
 *
 * 期間内の承認済みの仕入の伝票:
 *   PR-1 仕入 1,000円(数量10・P-1・EMP001)、PR-2 仕入 1,500円(10・P-1・EMP001)、PR-3 返品 250円(2・P-1・EMP001)、
 *   PR-6 値引 50円(1・P-2・品目なし)、PR-7 訂正 30円(1・P-2・品目B)、PR-8 仕入 400円(1・P-2・品目B)、PR-11 仕入 60円(1・P-1・EMP002、4/1 0時)
 *   → 仕入 2,960円・返品 −250円・値引 −50円・訂正 −30円・純仕入 2,630円・純数量 18・伝票 7 件
 * 数えない: 下書き PR-4、承認待ち PR-12、期間外 PR-9(7/1)・PR-10(3/31 23時台)、前年 PR-5(前年の純仕入 1,000円)
 */
export async function seedPurchasesFixtures(db: AppDb): Promise<void> {
  await seedAnalyticsMasters(db);

  await insertEach(db, schema.purchaseRecognitions, [
    { id: "PR-1", partnerId: "P-1", recognitionDate: jst("2026-05-10T00:00:00"), status: "APPROVED", documentType: "PURCHASE", purchasePersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "PR-2", partnerId: "P-1", recognitionDate: jst("2026-06-01T00:00:00"), status: "APPROVED", documentType: "PURCHASE", purchasePersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "PR-3", partnerId: "P-1", recognitionDate: jst("2026-06-10T00:00:00"), status: "APPROVED", documentType: "RETURN", purchasePersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "PR-4", partnerId: "P-1", recognitionDate: jst("2026-05-15T00:00:00"), status: "DRAFT", documentType: "PURCHASE", ...auditColumns },
    { id: "PR-5", partnerId: "P-1", recognitionDate: jst("2025-05-01T00:00:00"), status: "APPROVED", documentType: "PURCHASE", purchasePersonEmployeeNumber: "EMP001", ...auditColumns },
    { id: "PR-6", partnerId: "P-2", recognitionDate: jst("2026-05-20T00:00:00"), status: "APPROVED", documentType: "DISCOUNT", ...auditColumns },
    { id: "PR-7", partnerId: "P-2", recognitionDate: jst("2026-05-25T00:00:00"), status: "APPROVED", documentType: "CORRECTION", ...auditColumns },
    { id: "PR-8", partnerId: "P-2", recognitionDate: jst("2026-05-26T00:00:00"), status: "APPROVED", documentType: "PURCHASE", ...auditColumns },
    { id: "PR-9", partnerId: "P-2", recognitionDate: jst("2026-07-01T00:00:00"), status: "APPROVED", documentType: "PURCHASE", ...auditColumns },
    { id: "PR-10", partnerId: "P-2", recognitionDate: jst("2026-03-31T23:59:59"), status: "APPROVED", documentType: "PURCHASE", ...auditColumns },
    { id: "PR-11", partnerId: "P-1", recognitionDate: jst("2026-04-01T00:00:00"), status: "APPROVED", documentType: "PURCHASE", purchasePersonEmployeeNumber: "EMP002", ...auditColumns },
    { id: "PR-12", partnerId: "P-2", recognitionDate: jst("2026-05-27T00:00:00"), status: "PENDING_APPROVAL", documentType: "PURCHASE", ...auditColumns },
  ]);
  await insertEach(db, schema.purchaseRecognitionItems, [
    { id: "PRI-1", purchaseRecognitionId: "PR-1", itemId: "ITEM-A", itemName: "品目A", quantity: 10, unitPrice: 100, amount: 1000 },
    { id: "PRI-2", purchaseRecognitionId: "PR-2", itemId: "ITEM-A", itemName: "品目A", quantity: 10, unitPrice: 150, amount: 1500 },
    { id: "PRI-3", purchaseRecognitionId: "PR-3", itemId: "ITEM-A", itemName: "品目A", quantity: 2, unitPrice: 125, amount: 250 },
    { id: "PRI-4", purchaseRecognitionId: "PR-4", itemId: "ITEM-A", itemName: "品目A", quantity: 100, unitPrice: 1, amount: 100 },
    { id: "PRI-5", purchaseRecognitionId: "PR-5", itemId: "ITEM-A", itemName: "品目A", quantity: 10, unitPrice: 100, amount: 1000 },
    { id: "PRI-6", purchaseRecognitionId: "PR-6", itemId: null, itemName: "値引", quantity: 1, unitPrice: 50, amount: 50 },
    { id: "PRI-7", purchaseRecognitionId: "PR-7", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 30, amount: 30 },
    { id: "PRI-8", purchaseRecognitionId: "PR-8", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 400, amount: 400 },
    { id: "PRI-9", purchaseRecognitionId: "PR-9", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 77, amount: 77 },
    { id: "PRI-10", purchaseRecognitionId: "PR-10", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 4321, amount: 4321 },
    { id: "PRI-11", purchaseRecognitionId: "PR-11", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 60, amount: 60 },
    { id: "PRI-12", purchaseRecognitionId: "PR-12", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 9999, amount: 9999 },
  ]);
}
