import * as v from "valibot";

// 在庫の月次の締め(月別総平均法)の API の形。backend(routes/admin/inventory-cost-closing)と frontend の両方で使う
// 日時は JSON では ISO 文字列で届く。月は YYYY-MM 形式

const monthText = v.pipe(v.string(), v.regex(/^\d{4}-(0[1-9]|1[0-2])$/, "月の形式が不正です(YYYY-MM)"));

/** 締めた月の1行(画面の一覧。warning は締めた後に、その月の仕入が更新されたことを示す) */
export const inventoryCostClosingRowSchema = v.object({
  month: v.string(),
  closedAt: v.string(),
  closedBy: v.string(),
  memo: v.nullable(v.string()),
  warning: v.boolean(),
});

/** 締めの状況(GET /status) */
export const inventoryCostClosingStatusSchema = v.object({
  /** 今日の日本時間の月(YYYY-MM) */
  currentMonth: v.string(),
  /** 締められる最後の月(今月の前月)。まだ1件も締めていなくても返す */
  closableUntilMonth: v.string(),
  /** 締めた月が1件でもあるか。無い時は最初に締める月を選ぶ */
  hasClosing: v.boolean(),
  /** 最後に締めた月(無ければ null) */
  latestClosedMonth: v.nullable(v.string()),
  /** 次に締める月(締めた月の翌月。無ければ null) */
  nextMonth: v.nullable(v.string()),
  /** 警告のある締めた月の数 */
  warningCount: v.number(),
  /** 締めた月(古い順) */
  closings: v.array(inventoryCostClosingRowSchema),
  /** 期首の単価の件数(CSV 取込と自動計算の別) */
  openingCosts: v.object({
    csvCount: v.number(),
    autoCount: v.number(),
  }),
});

/** 締め・締め直しの結果。締め直しは一度に一部の月だけ処理するため、done と nextMonth で続きを知らせる */
export const inventoryCostClosingResultSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  /** この回に計算した月(古い順) */
  processedMonths: v.array(v.string()),
  /** まだ計算していない月があれば、その最初の月(続きは fromMonth にこの値を渡して呼ぶ) */
  nextMonth: v.nullable(v.string()),
  /** 締め直しが終わったか(nextMonth が無い) */
  done: v.boolean(),
});

/** 締めた月の1品目の行(GET /months/:month) */
export const inventoryMonthlyCostRowSchema = v.object({
  itemId: v.string(),
  itemName: v.nullable(v.string()),
  openingQuantity: v.number(),
  openingValue: v.number(),
  purchaseQuantity: v.number(),
  purchaseValue: v.number(),
  closingQuantity: v.number(),
  closingValue: v.number(),
  /** 評価単価(決まらない時は null) */
  unitCost: v.nullable(v.number()),
});

/** 締めた月の明細(ページング付き) */
export const inventoryMonthDetailResponseSchema = v.object({
  month: v.string(),
  closedAt: v.string(),
  closedBy: v.string(),
  warning: v.boolean(),
  data: v.array(inventoryMonthlyCostRowSchema),
  pagination: v.object({
    page: v.number(),
    limit: v.number(),
    total: v.number(),
    totalPages: v.number(),
  }),
});

/** 期首の単価の1行(source: AUTO = 自動計算 / CSV = CSV取込) */
export const inventoryOpeningCostRowSchema = v.object({
  itemId: v.string(),
  itemName: v.nullable(v.string()),
  unitCost: v.number(),
  source: v.picklist(["AUTO", "CSV"]),
  updatedAt: v.string(),
});

export const inventoryOpeningCostListSchema = v.array(inventoryOpeningCostRowSchema);

/** 締め・締め直しの入力 */
export const closeInventoryCostMonthInputSchema = v.object({
  month: monthText,
});

export const recloseInventoryCostInputSchema = v.object({
  fromMonth: monthText,
});

export type InventoryCostClosingRow = v.InferOutput<typeof inventoryCostClosingRowSchema>;
export type InventoryCostClosingStatus = v.InferOutput<typeof inventoryCostClosingStatusSchema>;
export type InventoryCostClosingResult = v.InferOutput<typeof inventoryCostClosingResultSchema>;
export type InventoryMonthlyCostRow = v.InferOutput<typeof inventoryMonthlyCostRowSchema>;
export type InventoryMonthDetailResponse = v.InferOutput<typeof inventoryMonthDetailResponseSchema>;
export type InventoryOpeningCostRow = v.InferOutput<typeof inventoryOpeningCostRowSchema>;
