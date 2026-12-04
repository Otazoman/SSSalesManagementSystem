// ==========================================
// schema-biz-analysis.ts: 分析の品目分類・在庫の月次の締め・月別総平均法の評価単価
//
// 責務:
//   - 分析用の品目の分類(品目マスタとは別に持つ。分析の集計の単位に使う)
//   - 在庫の月次の締め(締めた月)、品目ごとの月の評価単価の計算結果、期首の在庫の単価
//
// 他ファイルとの関係:
//   - schema-core.ts: 品目マスタ(items)を参照する
// ==========================================

import {
  sqliteTable,
  text,
  integer,
  real,
  primaryKey,
  index,
} from "drizzle-orm/sqlite-core";
import { items } from "./schema-core";
import { withAuditColumns } from "./schema-helpers";

// 分析用の品目の分類。品目マスタの区分とは別に持ち、分析の集計の単位に使う
export const analysisItemCategories = sqliteTable("analysis_item_categories", {
  // 分類コード(主キー)
  code: text("code").primaryKey(),
  // 分類名(画面に表示する名前)
  name: text("name").notNull(),
  // 並び順(小さいほど先に表示する)
  sortOrder: integer("sort_order").notNull().default(0),
  // 有効かどうか(無効の分類は新しい集計の選択肢に出さない)
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  // 備考
  memo: text("memo"),
  ...withAuditColumns(),
});

// 分類と品目の紐づけ。1つの品目を複数の分類に入れられる
export const analysisItemCategoryItems = sqliteTable(
  "analysis_item_category_items",
  {
    // 分類コード(分類が削除されたら紐づけも一緒に削除する)
    categoryCode: text("category_code")
      .notNull()
      .references(() => analysisItemCategories.code, { onDelete: "cascade" }),
    // 品目ID(品目マスタの品目)
    itemId: text("item_id")
      .notNull()
      .references(() => items.id),
    // 登録した人(従業員番号。FK制約は意図的に外している)
    createdBy: text("created_by").notNull(),
    // 登録日時
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.categoryCode, table.itemId] }),
    index("analysis_item_category_items_item_idx").on(table.itemId),
  ],
);

// 在庫の月次の締め。締めた月を1行ずつ持つ
export const inventoryCostClosings = sqliteTable("inventory_cost_closings", {
  // 締めた月(YYYY-MM形式。主キー)
  month: text("month").primaryKey(),
  // 締めた人(従業員番号。FK制約は意図的に外している)
  closedBy: text("closed_by").notNull(),
  // 締めた日時
  closedAt: integer("closed_at", { mode: "timestamp" }).notNull(),
  // 備考
  memo: text("memo"),
});

// 品目ごとの月の評価単価の計算結果。単価は会社全体で1つ(倉庫・ロケーションごとには持たない)
export const itemMonthlyCosts = sqliteTable(
  "item_monthly_costs",
  {
    // 対象の月(YYYY-MM形式)
    month: text("month").notNull(),
    // 品目ID(品目マスタの品目)
    itemId: text("item_id")
      .notNull()
      .references(() => items.id),
    // 計算の方法。今は MONTHLY_AVERAGE(月別総平均法)だけ。後から別の方法を足せるように持つ
    method: text("method").notNull().default("MONTHLY_AVERAGE"),
    // 月初の数量
    openingQuantity: real("opening_quantity").notNull().default(0),
    // 月初の金額
    openingValue: integer("opening_value").notNull().default(0),
    // 月中の仕入の数量
    purchaseQuantity: real("purchase_quantity").notNull().default(0),
    // 月中の仕入の金額
    purchaseValue: integer("purchase_value").notNull().default(0),
    // 月末の数量
    closingQuantity: real("closing_quantity").notNull().default(0),
    // 月末の金額
    closingValue: integer("closing_value").notNull().default(0),
    // 評価単価(単価が決まらない時は null)
    unitCost: real("unit_cost"),
    // 計算した日時
    calculatedAt: integer("calculated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.month, table.itemId, table.method] }),
    index("item_monthly_costs_item_month_idx").on(table.itemId, table.month),
  ],
);

// 期首の在庫の単価。最初に締める月の前月末の単価を品目ごとに1つ持つ
export const itemOpeningCosts = sqliteTable("item_opening_costs", {
  // 品目ID(主キー。品目マスタの品目)
  itemId: text("item_id")
    .primaryKey()
    .references(() => items.id),
  // 期首の単価
  unitCost: real("unit_cost").notNull(),
  // 単価の出どころ('AUTO'=自動計算 | 'CSV'=CSV取込)
  source: text("source").notNull(),
  ...withAuditColumns(),
});
