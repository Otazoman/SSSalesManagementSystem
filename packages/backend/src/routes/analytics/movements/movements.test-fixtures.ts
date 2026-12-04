import { inArray } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import { auditColumns, insertEach, seedAnalyticsMasters } from "../common/analytics-test-fixtures";

// 入荷・出荷の分析のテスト用の共通のマスタ(受注・発注・仕入の分析のマスタに、倉庫と科目を足す)。
// 倉庫: WH-A(本社倉庫)・WH-B(第2倉庫)。科目: ACC-MV。明細の場所は LOC-1(場所のマスタは集計に使わない)
export const MV_ACCOUNT = "ACC-MV";
export const MV_LOCATION = "LOC-1";

/** 入荷・出荷の表を空にし、共通のマスタ(取引先・品目・担当者・部門・倉庫・科目)を入れる */
export async function seedMovementMasters(db: AppDb): Promise<void> {
  await db.delete(schema.itemReceiptItems);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.itemShipmentItems);
  await db.delete(schema.itemShipmentHeaders);
  // 伝票が指す指示を、指示の表の順に消す(指示は発注・受注を指す。明細は伝票の後で消す)
  await db.delete(schema.itemReceiptInstructionItems);
  await db.delete(schema.itemReceiptInstructions);
  await db.delete(schema.itemShipmentInstructionItems);
  await db.delete(schema.itemShipmentInstructions);
  await seedAnalyticsMasters(db);
  await db.delete(schema.warehouses).where(inArray(schema.warehouses.id, ["WH-A", "WH-B"]));
  await db.delete(schema.accounts).where(inArray(schema.accounts.code, [MV_ACCOUNT]));
  await insertEach(db, schema.accounts, [{ code: MV_ACCOUNT, name: "分析テスト科目", ...auditColumns }]);
  await insertEach(db, schema.warehouses, [
    { id: "WH-A", name: "本社倉庫", warehouseType: "INTERNAL", status: "active", ...auditColumns },
    { id: "WH-B", name: "第2倉庫", warehouseType: "INTERNAL", status: "active", ...auditColumns },
  ]);
}
