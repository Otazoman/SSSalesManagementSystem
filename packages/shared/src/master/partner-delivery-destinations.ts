import * as v from "valibot";
import { requiredString } from "../validation/common-schema";

// 新規要望(2026-09-23): 取引先ごとの複数納品先(受注の納品先選択で使う)。
// 入力チェックと応答の定義は packages/shared/src/master/partner-delivery-destinations.ts に1か所だけ置く

// 一覧の検索条件(GET /api/partner-delivery-destinations の query)。件数の上限・page/limit は無い(配列を返す)
export const partnerDeliveryDestinationsQuerySchema = v.object({
  partnerId: v.optional(v.string()),
  status: v.optional(v.string()),
});

// 新規登録用ボディ(POST /api/partner-delivery-destinations/register)
export const createPartnerDeliveryDestinationSchema = v.object({
  partnerId: requiredString("取引先IDは必須です"),
  name: requiredString("納品先名は必須です"),
  postalCode: v.optional(v.nullable(v.string())),
  address: v.optional(v.nullable(v.string())),
  phone: v.optional(v.nullable(v.string())),
  memo: v.optional(v.nullable(v.string())),
});

// 更新用ボディ(PUT /api/partner-delivery-destinations/:id)
export const updatePartnerDeliveryDestinationSchema = v.object({
  name: requiredString("納品先名は必須です"),
  postalCode: v.optional(v.nullable(v.string())),
  address: v.optional(v.nullable(v.string())),
  phone: v.optional(v.nullable(v.string())),
  memo: v.optional(v.nullable(v.string())),
  // DB の partner_delivery_destinations.status・画面の選択肢と同じ3つだけ受け付ける
  status: v.picklist(["active", "temporary", "suspended"], "ステータスは active・temporary・suspended のいずれかを指定してください"),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の repository は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 納品先1件(DB の partner_delivery_destinations 行。監査列を含む)
export const partnerDeliveryDestinationRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  name: v.string(),
  postalCode: v.nullable(v.string()),
  address: v.nullable(v.string()),
  phone: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  status: v.string(),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧(GET /api/partner-delivery-destinations): 配列をそのまま返す
export const partnerDeliveryDestinationListResponseSchema = v.array(partnerDeliveryDestinationRecordSchema);

// 新規登録の応答(POST /api/partner-delivery-destinations/register)。承認が有効な時は status が temporary
export const registerPartnerDeliveryDestinationResponseSchema = v.object({
  success: v.boolean(),
  id: v.string(),
  status: v.string(),
  message: v.string(),
});

export type CreatePartnerDeliveryDestinationInput = v.InferOutput<typeof createPartnerDeliveryDestinationSchema>;
export type UpdatePartnerDeliveryDestinationInput = v.InferOutput<typeof updatePartnerDeliveryDestinationSchema>;
export type PartnerDeliveryDestinationQuery = v.InferOutput<typeof partnerDeliveryDestinationsQuerySchema>;
/** JSON で受け取る納品先1件(frontend が使う型) */
export type PartnerDeliveryDestinationRecord = v.InferInput<typeof partnerDeliveryDestinationRecordSchema>;
/** backend の repository が返す納品先1件(DB の行。日時は Date) */
export type PartnerDeliveryDestinationRecordRow = v.InferOutput<typeof partnerDeliveryDestinationRecordSchema>;
