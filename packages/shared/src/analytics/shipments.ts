// 出荷の分析(GET /api/analytics/shipments)の条件・応答の定義。定義の本体は movements.ts(入荷・出荷で共通)。
// 出荷日(日本時間)の期間で、承認済み(APPROVED)の出荷の明細を集計する。担当者は受注(出荷に紐づく受注)の担当者。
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

export const SHIPMENTS_GROUP_BY_VALUES = MOVEMENT_GROUP_BY_VALUES;
export type ShipmentsGroupBy = MovementGroupBy;
export const SHIPMENTS_GROUP_BY_LABELS = movementGroupByLabels("shipment");

export const shipmentsAnalyticsQuerySchema = movementAnalyticsQuerySchema;
export const shipmentsAnalyticsResponseSchema = movementAnalyticsResponseSchema;

export type ShipmentsAnalyticsQuery = MovementAnalyticsQuery;
export type ShipmentsAnalyticsRow = MovementAnalyticsRow;
export type ShipmentsAnalyticsResponse = MovementAnalyticsResponse;
