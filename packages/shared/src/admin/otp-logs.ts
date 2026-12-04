import * as v from "valibot";
import { paginationMetaSchema } from "../master/units";

// OTPダウンロードログの応答の定義(backend の応答・frontend の型が同じ定義を使う)
// 確認コードのハッシュ(otpCode)は応答に含めない。日時は JSON では ISO 文字列

// strictObject: 定義にない列(例: otpCode)が応答に混ざると検査で失敗する(フラグ on のテストで検出する)
const otpDownloadLogResponseSchema = v.strictObject({
  id: v.string(),
  documentType: v.string(),
  documentId: v.string(),
  attachmentId: v.string(),
  email: v.string(),
  expiresAt: v.nullable(v.string()),
  attemptCount: v.number(),
  verifiedAt: v.nullable(v.string()),
  createdAt: v.nullable(v.string()),
  quoteTitle: v.nullable(v.string()),
  partnerName: v.nullable(v.string()),
});

/** POST /search の応答: page/limit 未指定時は配列、指定時は {data, pagination} */
export const otpLogSearchResponseSchema = v.union([
  v.array(otpDownloadLogResponseSchema),
  v.object({
    data: v.array(otpDownloadLogResponseSchema),
    pagination: paginationMetaSchema,
  }),
]);
