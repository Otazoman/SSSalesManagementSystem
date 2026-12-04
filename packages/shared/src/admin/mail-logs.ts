import * as v from "valibot";
import { paginationMetaSchema } from "../master/units";

// メール配信ログ(mail_delivery_logs)の応答の定義。backend の drizzle の行(select())をそのまま返す
// 日時は JSON では ISO 文字列になる(Date → string)

export const mailDeliveryLogResponseSchema = v.object({
  id: v.string(),
  type: v.string(),
  category: v.string(),
  documentId: v.string(),
  smtpFrom: v.nullable(v.string()),
  recipientTo: v.string(),
  recipientCc: v.nullable(v.string()),
  subject: v.string(),
  body: v.nullable(v.string()),
  attachedR2Path: v.nullable(v.string()),
  status: v.string(),
  errorMessage: v.nullable(v.string()),
  retryCount: v.number(),
  nextAttemptAt: v.nullable(v.string()),
  performedById: v.nullable(v.string()),
  performedAt: v.string(),
});

/** POST /search の応答: page/limit 未指定時は配列、指定時は {data, pagination} */
export const mailLogSearchResponseSchema = v.union([
  v.array(mailDeliveryLogResponseSchema),
  v.object({
    data: v.array(mailDeliveryLogResponseSchema),
    pagination: paginationMetaSchema,
  }),
]);
