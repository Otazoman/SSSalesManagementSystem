// 廃棄(stock_disposals)の入力チェック・応答の定義。backend の入力チェック・service の型・frontend の型が同じ定義を使う。
// 本文(入力チェック)は backend の <name>.schema.ts から移した(ルールとメッセージは変えていない)。

import * as v from "valibot";
import { documentDateTime, documentListResponseSchema } from "./document-response";
import { quantityDecimals } from "../validation/quantity-decimals";
import { stockQualityStatusSchema } from "./stock-quality-status";

export const createDisposalSchema = v.object({
  itemId: v.string("品目IDは必須です"),
  warehouseId: v.string("倉庫IDは必須です"),
  locationId: v.string("ロケーションIDは必須です"),
  lotNumber: v.optional(v.string(), "NONE"),
  accountCode: v.optional(v.nullable(v.string())),
  qualityStatus: v.optional(stockQualityStatusSchema, "NORMAL"),
  quantity: v.pipe(
    v.number("数量は数値で指定してください"),
    v.minValue(0.001, "数量は0より大きい値を指定してください"),
    quantityDecimals(),
  ),
  memo: v.optional(v.nullable(v.string())),
  // 追加要望F: 申請者が複数部門に所属する場合に選択した申請部門(任意)
  applicantDepartmentSurrogateId: v.optional(v.nullable(v.string())),
});

export type CreateDisposalInput = v.InferOutput<typeof createDisposalSchema>;

// 廃棄履歴一覧の検索クエリ
export const GetDisposalsQuerySchema = v.object({
  status: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  createdBy: v.optional(v.string()),
  // K-2-f: 品目・ロケーション・倉庫による検索
  itemId: v.optional(v.string()),
  locationId: v.optional(v.string()),
  warehouseId: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

export type GetDisposalsQuery = v.InferOutput<typeof GetDisposalsQuerySchema>;

// CSV一括登録(1行=1廃棄)
export const bulkRegisterDisposalSchema = v.object({
  csvData: v.string("CSVデータは文字列で指定してください"),
});

export type BulkRegisterDisposalInput = v.InferOutput<typeof bulkRegisterDisposalSchema>;

// ---- 応答 ----

// disposal1件(テーブルの全列。一覧の要素・詳細とも、service は DB の行をそのまま返す)
export const disposalRecordSchema = v.object({
  id: v.string(),
  itemId: v.string(),
  warehouseId: v.string(),
  locationId: v.string(),
  lotNumber: v.string(),
  accountCode: v.string(),
  qualityStatus: v.string(),
  quantity: v.number(),
  status: v.string(),
  currentApprovalLayer: v.number(),
  approvalFlowId: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: documentDateTime,
});

// 一覧(GET): 常に {data, pagination}
export const disposalListResponseSchema = documentListResponseSchema(disposalRecordSchema);

// 確定・再申請・CSV 取込の応答
export const disposalMutationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  disposalId: v.string(),
});

export type StockDisposalRecord = v.InferInput<typeof disposalRecordSchema>;
export type StockDisposalListResponse = v.InferInput<typeof disposalListResponseSchema>;
