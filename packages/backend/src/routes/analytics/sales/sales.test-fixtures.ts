import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";

// 売上・粗利の分析のテスト用の固定データ(テストから DB を渡して使う)。日付は日本時間で書く(保存は unix 秒)
const now = new Date("2026-12-01T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

export const jst = (ymdHms: string) => new Date(`${ymdHms}+09:00`);

// D1 は1文の変数の数に上限(100)があるため、複数行は1行ずつ入れる
async function insertEach(db: AppDb, table: Parameters<AppDb["insert"]>[0], rows: object[]): Promise<void> {
  for (const row of rows) {
    await db.insert(table).values(row as never);
  }
}

/** 既存の表を全部空にする(外部キーの順に消す) */
export async function clearAnalyticsTables(db: AppDb): Promise<void> {
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.items);
  await db.delete(schema.units);
  await db.delete(schema.partners);
  await db.delete(schema.userRoles);
  await db.delete(schema.departments);
  await db.delete(schema.roles);
  await db.delete(schema.users);
}

/**
 * 固定データ(2026年度 = 2026-04-01〜2027-03-31 を想定し、期間は 2026-04-01〜2026-06-30 で検証する)
 *
 * 品目A(ITEM-A): 仕入 PR-1 10個・1,000円、PR-2 10個・1,500円、赤伝の仕入 PR-3 −2個・−250円 → 期間平均 125円(2,250 ÷ 18)
 *   下書きの仕入 PR-4 と期間外の仕入 PR-5 は数えない(入っていたら平均が変わる)
 * 品目B(ITEM-B): 期間の仕入なし → 原価不明
 */
export async function seedSalesFixtures(db: AppDb): Promise<void> {
  await clearAnalyticsTables(db);

  await db.insert(schema.departments).values({
    surrogateId: "DEP1",
    id: "D1",
    name: "営業1部",
    validFrom: new Date("2020-01-01T00:00:00Z"),
    ...audit,
  });
  await db.insert(schema.roles).values({ id: "general_user", name: "一般", createdAt: now });
  await insertEach(db, schema.users, [
    { id: "user-001", employeeNumber: "EMP001", email: "emp001@example.com", name: "田中", createdAt: now, updatedAt: now },
    { id: "user-002", employeeNumber: "EMP002", email: "emp002@example.com", name: "佐藤", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.userRoles).values({ userId: "user-001", roleId: "general_user", departmentSurrogateId: "DEP1" });

  await insertEach(db, schema.partners, [
    { id: "P-1", name: "得意先A", type: "CUSTOMER", ...audit },
    { id: "P-2", name: "得意先B", type: "CUSTOMER", ...audit },
  ]);
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit });
  await insertEach(db, schema.items, [
    { id: "ITEM-A", name: "品目A", baseUnitCode: "PCS", ...audit },
    { id: "ITEM-B", name: "品目B", baseUnitCode: "PCS", ...audit },
  ]);

  // 仕入
  await insertEach(db, schema.purchaseRecognitions, [
    { id: "PR-1", partnerId: "P-1", recognitionDate: jst("2026-05-10T00:00:00"), status: "APPROVED", documentType: "PURCHASE", ...audit },
    { id: "PR-2", partnerId: "P-1", recognitionDate: jst("2026-06-01T00:00:00"), status: "APPROVED", documentType: "PURCHASE", ...audit },
    { id: "PR-3", partnerId: "P-1", recognitionDate: jst("2026-06-10T00:00:00"), status: "APPROVED", documentType: "RETURN", ...audit },
    { id: "PR-4", partnerId: "P-1", recognitionDate: jst("2026-05-15T00:00:00"), status: "DRAFT", documentType: "PURCHASE", ...audit },
    { id: "PR-5", partnerId: "P-1", recognitionDate: jst("2025-05-01T00:00:00"), status: "APPROVED", documentType: "PURCHASE", ...audit },
  ]);
  await insertEach(db, schema.purchaseRecognitionItems, [
    { id: "PRI-1", purchaseRecognitionId: "PR-1", itemId: "ITEM-A", itemName: "品目A", quantity: 10, unitPrice: 100, amount: 1000 },
    { id: "PRI-2", purchaseRecognitionId: "PR-2", itemId: "ITEM-A", itemName: "品目A", quantity: 10, unitPrice: 150, amount: 1500 },
    { id: "PRI-3", purchaseRecognitionId: "PR-3", itemId: "ITEM-A", itemName: "品目A", quantity: 2, unitPrice: 125, amount: 250 },
    { id: "PRI-4", purchaseRecognitionId: "PR-4", itemId: "ITEM-A", itemName: "品目A", quantity: 100, unitPrice: 1, amount: 100 },
    { id: "PRI-5", purchaseRecognitionId: "PR-5", itemId: "ITEM-A", itemName: "品目A", quantity: 1000, unitPrice: 1, amount: 1000 },
  ]);

  // 売上(伝票の金額は明細の amount。返品・値引・訂正は正の値で保存する)
  await insertEach(db, schema.salesInvoices, [
    { id: "SI-1", partnerId: "P-1", invoiceDate: jst("2026-05-01T00:00:00"), status: "APPROVED", documentType: "SALE", salesPersonEmployeeNumber: "EMP001", ...audit },
    { id: "SI-2", partnerId: "P-1", invoiceDate: jst("2026-05-15T00:00:00"), status: "APPROVED", documentType: "RETURN", salesPersonEmployeeNumber: "EMP001", ...audit },
    { id: "SI-3", partnerId: "P-2", invoiceDate: jst("2026-05-20T00:00:00"), status: "APPROVED", documentType: "DISCOUNT", ...audit },
    { id: "SI-4", partnerId: "P-2", invoiceDate: jst("2026-05-25T00:00:00"), status: "APPROVED", documentType: "SALE", ...audit },
    { id: "SI-5", partnerId: "P-2", invoiceDate: jst("2026-05-26T00:00:00"), status: "APPROVED", documentType: "SALE", ...audit },
    { id: "SI-6", partnerId: "P-1", invoiceDate: jst("2026-05-02T00:00:00"), status: "DRAFT", documentType: "SALE", ...audit },
    { id: "SI-7", partnerId: "P-1", invoiceDate: jst("2026-06-05T00:00:00"), status: "APPROVED", documentType: "CORRECTION", salesPersonEmployeeNumber: "EMP001", ...audit },
    { id: "SI-8", partnerId: "P-1", invoiceDate: jst("2025-05-10T00:00:00"), status: "APPROVED", documentType: "SALE", salesPersonEmployeeNumber: "EMP001", ...audit },
    { id: "SI-9", partnerId: "P-1", invoiceDate: jst("2026-07-01T00:00:00"), status: "APPROVED", documentType: "SALE", ...audit },
  ]);
  await insertEach(db, schema.salesInvoiceItems, [
    { id: "SII-1", salesInvoiceId: "SI-1", itemId: "ITEM-A", itemName: "品目A", quantity: 4, unitPrice: 200, amount: 800 },
    { id: "SII-2", salesInvoiceId: "SI-2", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 200, amount: 200 },
    { id: "SII-3", salesInvoiceId: "SI-3", itemId: null, itemName: "値引", quantity: 1, unitPrice: 50, amount: 50 },
    { id: "SII-4", salesInvoiceId: "SI-4", itemId: "ITEM-B", itemName: "品目B", quantity: 1, unitPrice: 300, amount: 300 },
    { id: "SII-5", salesInvoiceId: "SI-5", itemId: null, itemName: "雑品", quantity: 1, unitPrice: 400, amount: 400 },
    { id: "SII-6", salesInvoiceId: "SI-6", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 99999, amount: 99999 },
    { id: "SII-7", salesInvoiceId: "SI-7", itemId: "ITEM-A", itemName: "品目A", quantity: 0, unitPrice: 30, amount: 30 },
    { id: "SII-8", salesInvoiceId: "SI-8", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 500, amount: 500 },
    { id: "SII-9", salesInvoiceId: "SI-9", itemId: "ITEM-A", itemName: "品目A", quantity: 1, unitPrice: 77, amount: 77 },
  ]);
}
