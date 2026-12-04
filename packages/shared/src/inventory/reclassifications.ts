// 品質区分変更(stock_reclassifications)の入力チェック・応答の定義。backend の入力チェック・service の型・frontend の型が同じ定義を使う。
// 本文(入力チェック)は backend の <name>.schema.ts から移した(ルールとメッセージは変えていない)。

import * as v from "valibot";
import { documentDateTime } from "./document-response";
import { quantityDecimals } from "../validation/quantity-decimals";
import { stockQualityStatusSchema } from "./stock-quality-status";

export const createReclassificationSchema = v.pipe(
  v.object({
    itemId: v.string("品目IDは必須です"),
    warehouseId: v.string("倉庫IDは必須です"),
    locationId: v.string("ロケーションIDは必須です"),
    lotNumber: v.optional(v.string(), "NONE"),
    accountCode: v.optional(v.nullable(v.string())),
    fromQualityStatus: stockQualityStatusSchema,
    toQualityStatus: stockQualityStatusSchema,
    quantity: v.pipe(
      v.number("数量は数値で指定してください"),
      v.minValue(0.001, "数量は0より大きい値を指定してください"),
      quantityDecimals(),
    ),
    memo: v.optional(v.nullable(v.string())),
    // 追加要望F: 申請者が複数部門に所属する場合に選択した申請部門(任意)
    applicantDepartmentSurrogateId: v.optional(v.nullable(v.string())),
  }),
  v.check(
    (input) => input.fromQualityStatus !== input.toQualityStatus,
    "変更元と変更先の品質区分は異なる値を指定してください",
  ),
);

export type CreateReclassificationInput = v.InferOutput<typeof createReclassificationSchema>;

// 品質区分変更履歴一覧の検索クエリ
export const GetReclassificationsQuerySchema = v.object({
  status: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  createdBy: v.optional(v.string()),
});

export type GetReclassificationsQuery = v.InferOutput<typeof GetReclassificationsQuerySchema>;

// ---- 応答 ----

// reclassification1件(テーブルの全列。一覧の要素・詳細とも、service は DB の行をそのまま返す)
export const reclassificationRecordSchema = v.object({
  id: v.string(),
  itemId: v.string(),
  warehouseId: v.string(),
  locationId: v.string(),
  lotNumber: v.string(),
  accountCode: v.string(),
  fromQualityStatus: v.string(),
  toQualityStatus: v.string(),
  quantity: v.number(),
  status: v.string(),
  currentApprovalLayer: v.number(),
  approvalFlowId: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: documentDateTime,
});

// 確定・再申請の応答(品質区分変更には一覧の API・CSV 取込が無い)
export const reclassificationMutationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  reclassificationId: v.string(),
});

export type StockReclassificationRecord = v.InferInput<typeof reclassificationRecordSchema>;
