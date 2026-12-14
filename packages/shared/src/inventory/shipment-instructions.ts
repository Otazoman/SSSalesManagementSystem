import * as v from "valibot";
import { quantityDecimals } from "../validation/quantity-decimals";

// 出荷指示(item_shipment_instruction*)の入力チェック・応答の定義。backend の入力チェック・service の型・frontend の型が同じ定義を使う。

export const shipmentInstructionItemInputSchema = v.object({
  itemId: v.string("品目IDは必須です"),
  lotNumber: v.optional(v.string(), "NONE"),
  accountCode: v.optional(v.nullable(v.string())),
  instructedQuantity: v.pipe(
    v.number("数量は数値で指定してください"),
    v.minValue(0.001, "数量は0より大きい値を指定してください"),
    quantityDecimals(),
  ),
  memo: v.optional(v.nullable(v.string())),
  // Item7残課題6: この明細がどの受注明細の消込対象かを示す(任意、単独作成の出荷指示ではnull)
  salesOrderItemId: v.optional(v.nullable(v.string())),
});

export const createShipmentInstructionSchema = v.object({
  // Item6 Phase6-4追加: 見積書と同様、管理番号を任意入力できるようにする。未指定時は自動採番する
  id: v.optional(v.nullable(v.string())),
  partnerId: v.string("得意先は必須です"),
  warehouseId: v.string("倉庫IDは必須です"),
  instructedShipDate: v.string("出荷予定日は必須です"),
  items: v.pipe(
    v.array(shipmentInstructionItemInputSchema),
    v.minLength(1, "明細を1件以上指定してください"),
  ),
  memo: v.optional(v.nullable(v.string())),
  // 追加要望F: 申請者が複数部門に所属する場合に選択した申請部門(任意)
  applicantDepartmentSurrogateId: v.optional(v.nullable(v.string())),
});

export type ShipmentInstructionItemInput = v.InferOutput<
  typeof shipmentInstructionItemInputSchema
>;
export type CreateShipmentInstructionInput = v.InferOutput<
  typeof createShipmentInstructionSchema
>;

export const GetShipmentInstructionsQuerySchema = v.object({
  status: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  createdBy: v.optional(v.string()),
  // BUG-162: 番号(id)または元の受注番号(salesOrderId)の部分一致(件名が無い指示のため。他の条件とは AND)
  keyword: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

export type GetShipmentInstructionsQuery = v.InferOutput<
  typeof GetShipmentInstructionsQuerySchema
>;

// Item6 Phase6-4: OTPダウンロード検証(外部公開)。宛先は倉庫マスタ登録メールへ固定するため、
// 見積のRequestDownloadOtpSchemaと異なりemail入力は不要
export const VerifyInstructionDownloadOtpSchema = v.object({
  otp: v.pipe(
    v.string(),
    v.regex(/^\d{4,8}$/, "確認コードは4〜8桁の数字で入力してください"),
  ),
});

export type VerifyInstructionDownloadOtpInput = v.InferOutput<
  typeof VerifyInstructionDownloadOtpSchema
>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 出荷指示ヘッダー1件(item_shipment_instructions の全列)
export const shipmentInstructionHeaderRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  warehouseId: v.string(),
  instructedShipDate: jsonDateTime,
  status: v.string(),
  currentApprovalLayer: v.number(),
  approvalFlowId: v.nullable(v.string()),
  instructionDocumentR2Path: v.nullable(v.string()),
  salesOrderId: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
});

// 出荷指示明細1件(item_shipment_instruction_items の全列 + 消込状況の2項目)
export const shipmentInstructionItemRecordSchema = v.object({
  id: v.string(),
  instructionHeaderId: v.nullable(v.string()),
  itemId: v.string(),
  salesOrderItemId: v.nullable(v.string()),
  lotNumber: v.string(),
  instructedQuantity: v.number(),
  accountCode: v.string(),
  memo: v.nullable(v.string()),
  // 消込状況(実績の数量の合計・指示数量から引いた残り)。service が付ける
  fulfilledQuantity: v.number(),
  remainingQuantity: v.number(),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const shipmentInstructionPaginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 出荷指示一覧(GET /api/shipment-instructions): 常に {data, pagination}
export const shipmentInstructionListResponseSchema = v.object({
  data: v.array(shipmentInstructionHeaderRecordSchema),
  pagination: shipmentInstructionPaginationMetaSchema,
});

// 出荷指示詳細(GET /api/shipment-instructions/:id): ヘッダー+明細(消込状況つき)
export const shipmentInstructionDetailResponseSchema = v.object({
  header: shipmentInstructionHeaderRecordSchema,
  items: v.array(shipmentInstructionItemRecordSchema),
});

// 発行・再申請の応答(承認機能ON/OFFで message が変わる)
export const shipmentInstructionSubmitResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  headerId: v.string(),
});

export type ShipmentInstructionHeaderRecord = v.InferInput<typeof shipmentInstructionHeaderRecordSchema>;
export type ShipmentInstructionItemRecord = v.InferInput<typeof shipmentInstructionItemRecordSchema>;
export type ShipmentInstructionListResponse = v.InferInput<typeof shipmentInstructionListResponseSchema>;
export type ShipmentInstructionDetailResponse = v.InferInput<typeof shipmentInstructionDetailResponseSchema>;
