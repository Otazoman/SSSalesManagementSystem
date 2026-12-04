import * as v from "valibot";
import { paginationMetaSchema } from "../master/units";

// 操作ログ(audit_logs)の応答の定義(backend の応答・frontend の型が同じ定義を使う)
// 日時は JSON では ISO 文字列(Date → string)。old/newValues は操作ごとに形が違う JSON のため unknown

/** GET /resources の応答(検索画面の選択肢) */
export const auditLogResourceOptionsResponseSchema = v.array(
  v.object({
    key: v.string(),
    label: v.string(),
  }),
);

const auditLogEntryResponseSchema = v.object({
  id: v.string(),
  userId: v.string(),
  action: v.string(),
  tableName: v.string(),
  screenName: v.string(),
  recordId: v.nullable(v.string()),
  oldValues: v.unknown(),
  newValues: v.unknown(),
  performedAt: v.string(),
  ipAddress: v.nullable(v.string()),
  userAgent: v.nullable(v.string()),
  requestMethod: v.nullable(v.string()),
  requestPath: v.nullable(v.string()),
});

/** POST /search の応答: page/limit 未指定時は配列、指定時は {data, pagination} */
export const auditLogSearchResponseSchema = v.union([
  v.array(auditLogEntryResponseSchema),
  v.object({
    data: v.array(auditLogEntryResponseSchema),
    pagination: paginationMetaSchema,
  }),
]);
