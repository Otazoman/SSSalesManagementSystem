// 現在庫(stocks)の一覧の検索クエリ(GET /api/stocks)。backend の stocks.schema.ts から移した
import * as v from "valibot";
import { documentDateTime, documentListResponseSchema } from "./document-response";

// 現在庫一覧の検索クエリ
export const GetStocksQuerySchema = v.object({
  itemId: v.optional(v.string()),
  warehouseId: v.optional(v.string()),
  locationId: v.optional(v.string()),
  qualityStatus: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
});

export type GetStocksQuery = v.InferOutput<typeof GetStocksQuerySchema>;

// 現在庫の1行(stocks の全列 + 品名・倉庫名・ロケーション名。leftJoin のため名前は null の可能性がある)
export const stockRecordSchema = v.object({
  id: v.string(),
  itemId: v.string(),
  itemName: v.nullable(v.string()),
  warehouseId: v.string(),
  warehouseName: v.nullable(v.string()),
  locationId: v.string(),
  locationName: v.nullable(v.string()),
  lotNumber: v.string(),
  accountCode: v.string(),
  qualityStatus: v.string(),
  quantity: v.number(),
  updatedAt: documentDateTime,
});

// 一覧(GET /api/stocks): page/limit 未指定時は配列、指定時は {data, pagination}
export const stockListResponseSchema = v.union([
  v.array(stockRecordSchema),
  documentListResponseSchema(stockRecordSchema),
]);
