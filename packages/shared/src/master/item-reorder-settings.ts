import * as v from "valibot";
import { requiredString } from "../validation/common-schema";
import { quantityDecimals } from "../validation/quantity-decimals";

// 発注点/安全在庫マスタ(item_reorder_settings: 品目×倉庫)の入力チェック・応答の定義。
// backend の入力チェック・応答の説明書・frontend の型が同じ定義を使う。
// (backend の item-reorder-settings.schema.ts は、既存の読み込み先を変えないためここを再公開する)

// Item9 Phase7: 発注点/安全在庫マスタ(品目×倉庫単位)の登録・更新用バリデーションスキーマ
export const ItemReorderSettingPayloadSchema = v.object({
  itemId: requiredString("品目は必須です。"),
  warehouseId: requiredString("倉庫は必須です。"),
  reorderPoint: v.pipe(v.number(), v.minValue(0, "発注点は0以上で入力してください。"), quantityDecimals()),
  safetyStock: v.pipe(v.number(), v.minValue(0, "安全在庫は0以上で入力してください。"), quantityDecimals()),
  memo: v.optional(v.nullable(v.string())),
  // BUG-098: 承認 ON の変更申請で、今の行を仮登録(temporary)にしてロックする時だけ送る(省略時は状態を変えない。新規登録では使わない)
  status: v.optional(v.picklist(["active", "temporary"])),
});

// ---- 応答 ----
// 発注点/安全在庫の状態(承認機能の有無で決まる。この2つだけ)
export const ItemReorderSettingStatusSchema = v.picklist(["active", "temporary"]);

// 発注点/安全在庫1件(一覧の応答。品目名・倉庫名・品目の既定単位/税区分を付与した形。監査列は含まない)
export const itemReorderSettingRecordSchema = v.object({
  id: v.string(),
  itemId: v.string(),
  itemName: v.string(),
  baseUnitCode: v.string(),
  taxCategoryCode: v.string(),
  warehouseId: v.string(),
  warehouseName: v.string(),
  reorderPoint: v.number(),
  safetyStock: v.number(),
  memo: v.nullable(v.string()),
  status: ItemReorderSettingStatusSchema,
});

// 一覧(GET /api/item-reorder-settings): 配列のみ(ページングなし)
export const itemReorderSettingListResponseSchema = v.array(itemReorderSettingRecordSchema);

// 欠品自動提案②(発注点方式)の候補1件: 発注点/安全在庫1件に、現在の利用可能在庫と提案数量を加えた形
export const itemReorderLowStockCandidateSchema = v.object({
  ...itemReorderSettingRecordSchema.entries,
  currentStock: v.number(),
  suggestedQuantity: v.number(),
});

// 低在庫候補一覧(GET /api/item-reorder-settings/low-stock-candidates): 配列のみ(ページングなし)
export const itemReorderLowStockCandidatesResponseSchema = v.array(itemReorderLowStockCandidateSchema);

// 新規登録の応答(POST /api/item-reorder-settings/register)。status は承認機能の有無で決まる
export const registerItemReorderSettingResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.string(),
  status: ItemReorderSettingStatusSchema,
});

// 更新・削除の応答({success, message})
export const itemReorderSettingMessageResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

export type ItemReorderSettingPayload = v.InferOutput<typeof ItemReorderSettingPayloadSchema>;
/** JSON で受け取る発注点/安全在庫1件(frontend が使う型) */
export type ItemReorderSettingRecord = v.InferInput<typeof itemReorderSettingRecordSchema>;
/** backend の service が返す発注点/安全在庫1件 */
export type ItemReorderSettingRecordRow = v.InferOutput<typeof itemReorderSettingRecordSchema>;
