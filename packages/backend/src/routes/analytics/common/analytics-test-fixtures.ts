import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";

// 見積・購買申請・受注・発注・仕入の分析のテスト用の共通の固定データ(マスタと、表を空にする処理)。日付は日本時間で書く(保存は unix 秒)
const now = new Date("2026-12-01T00:00:00Z");
export const auditColumns = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

/** 日本時間の日時から Date を作る(例: jst("2026-05-10T00:00:00")) */
export const jst = (ymdHms: string) => new Date(`${ymdHms}+09:00`);

// D1 は1文の変数の数に上限(100)があるため、複数行は1行ずつ入れる
export async function insertEach(db: AppDb, table: Parameters<AppDb["insert"]>[0], rows: object[]): Promise<void> {
  for (const row of rows) {
    await db.insert(table).values(row as never);
  }
}

/** 見積・受注・発注・購買申請・仕入・売上・マスタの表を全部空にする(外部キーの順に消す) */
export async function clearAllAnalyticsTables(db: AppDb): Promise<void> {
  await db.delete(schema.purchaseRequestItems);
  await db.delete(schema.purchaseRequests);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.orderItems);
  await db.delete(schema.orders);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.quoteItems);
  await db.delete(schema.quotes);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.items);
  await db.delete(schema.units);
  await db.delete(schema.partners);
  await db.delete(schema.userRoles);
  await db.delete(schema.departments);
  await db.delete(schema.roles);
  await db.delete(schema.users);
}

/**
 * 共通のマスタ: 部門 DEP1(営業1部)に担当者 EMP001(田中)が所属。EMP002(佐藤)は部門なし。
 * 取引先 P-1(得意先A)・P-2(得意先B)、品目 ITEM-A(品目A)・ITEM-B(品目B)。
 */
export async function seedAnalyticsMasters(db: AppDb): Promise<void> {
  await clearAllAnalyticsTables(db);

  await db.insert(schema.departments).values({
    surrogateId: "DEP1",
    id: "D1",
    name: "営業1部",
    validFrom: new Date("2020-01-01T00:00:00Z"),
    ...auditColumns,
  });
  await db.insert(schema.roles).values({ id: "general_user", name: "一般", createdAt: now });
  await insertEach(db, schema.users, [
    { id: "user-001", employeeNumber: "EMP001", email: "emp001@example.com", name: "田中", createdAt: now, updatedAt: now },
    { id: "user-002", employeeNumber: "EMP002", email: "emp002@example.com", name: "佐藤", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.userRoles).values({ userId: "user-001", roleId: "general_user", departmentSurrogateId: "DEP1" });

  await insertEach(db, schema.partners, [
    { id: "P-1", name: "得意先A", type: "CUSTOMER", ...auditColumns },
    { id: "P-2", name: "得意先B", type: "CUSTOMER", ...auditColumns },
  ]);
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...auditColumns });
  await insertEach(db, schema.items, [
    { id: "ITEM-A", name: "品目A", baseUnitCode: "PCS", ...auditColumns },
    { id: "ITEM-B", name: "品目B", baseUnitCode: "PCS", ...auditColumns },
  ]);
}
