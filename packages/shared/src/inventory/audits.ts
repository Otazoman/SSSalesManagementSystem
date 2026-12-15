// 棚卸(stock_audits)の入力チェック・応答の定義。backend の入力チェック・service の型・frontend の型が同じ定義を使う。
// 本文(入力チェック)は backend の <name>.schema.ts から移した(ルールとメッセージは変えていない)。

import * as v from "valibot";
import { documentDateTime, documentListResponseSchema } from "./document-response";
import { quantityDecimals } from "../validation/quantity-decimals";

export const createAuditSchema = v.object({
  itemId: v.string("品目IDは必須です"),
  warehouseId: v.string("倉庫IDは必須です"),
  locationId: v.string("ロケーションIDは必須です"),
  lotNumber: v.optional(v.string(), "NONE"),
  accountCode: v.optional(v.nullable(v.string())),
  qualityStatus: v.optional(v.string(), "NORMAL"),
  countedQuantity: v.pipe(v.number("実棚数量は数値で指定してください"), v.minValue(0, "実棚数量は0以上を指定してください"), quantityDecimals()),
  memo: v.optional(v.nullable(v.string())),
  // 追加要望F: 申請者が複数部門に所属する場合に選択した申請部門(任意)
  applicantDepartmentSurrogateId: v.optional(v.nullable(v.string())),
});

export type CreateAuditInput = v.InferOutput<typeof createAuditSchema>;

// 棚卸履歴一覧の検索クエリ
export const GetAuditsQuerySchema = v.object({
  status: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  createdBy: v.optional(v.string()),
  // 追加要望J-2-j: 品目・ロケーションによる検索
  itemId: v.optional(v.string()),
  locationId: v.optional(v.string()),
  // PERF-15: 倉庫による絞り込み(任意。ロケーションの候補を倉庫の中に絞るため)
  warehouseId: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

export type GetAuditsQuery = v.InferOutput<typeof GetAuditsQuerySchema>;

// CSV一括登録(1行=1棚卸)
export const bulkRegisterAuditSchema = v.object({
  csvData: v.string("CSVデータは文字列で指定してください"),
});

export type BulkRegisterAuditInput = v.InferOutput<typeof bulkRegisterAuditSchema>;

// ---- 応答 ----

// 棚卸1件(stock_audits の全列。一覧の要素・詳細とも、service は DB の行をそのまま返す)
export const auditRecordSchema = v.object({
  id: v.string(),
  itemId: v.string(),
  warehouseId: v.string(),
  locationId: v.string(),
  lotNumber: v.string(),
  accountCode: v.string(),
  qualityStatus: v.string(),
  theoreticalQuantity: v.number(),
  countedQuantity: v.number(),
  differenceQuantity: v.number(),
  status: v.string(),
  currentApprovalLayer: v.number(),
  approvalFlowId: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  qrCodeKey: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: documentDateTime,
});

// 棚卸履歴一覧(GET /api/stock-audits): 常に {data, pagination}
export const auditListResponseSchema = documentListResponseSchema(auditRecordSchema);

// 確定・再申請・CSV 取込の応答
export const auditMutationResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  auditId: v.string(),
});

export type StockAuditRecord = v.InferInput<typeof auditRecordSchema>;
export type StockAuditListResponse = v.InferInput<typeof auditListResponseSchema>;
