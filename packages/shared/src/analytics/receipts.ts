// 入荷の分析(GET /api/analytics/receipts)の条件・応答の定義。定義の本体は movements.ts(入荷・出荷で共通)。
// 入荷日(日本時間)の期間で、承認済み(APPROVED)の入荷の明細を集計する。担当者は発注(入荷に紐づく発注)の担当者。
import {
  movementAnalyticsQuerySchema,
  movementAnalyticsResponseSchema,
  movementGroupByLabels,
  MOVEMENT_GROUP_BY_VALUES,
  type MovementAnalyticsQuery,
  type MovementAnalyticsResponse,
  type MovementAnalyticsRow,
  type MovementGroupBy,
} from "./movements";

export const RECEIPTS_GROUP_BY_VALUES = MOVEMENT_GROUP_BY_VALUES;
export type ReceiptsGroupBy = MovementGroupBy;
export const RECEIPTS_GROUP_BY_LABELS = movementGroupByLabels("receipt");

export const receiptsAnalyticsQuerySchema = movementAnalyticsQuerySchema;
export const receiptsAnalyticsResponseSchema = movementAnalyticsResponseSchema;

export type ReceiptsAnalyticsQuery = MovementAnalyticsQuery;
export type ReceiptsAnalyticsRow = MovementAnalyticsRow;
export type ReceiptsAnalyticsResponse = MovementAnalyticsResponse;
