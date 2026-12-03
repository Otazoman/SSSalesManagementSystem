import * as v from "valibot";

// 帳票メール設定の応答の定義(backend の応答・frontend の型が同じ定義を使う)

/** PUT / (帳票メール設定の保存・更新)の応答 */
export const mailTemplateUpdateResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
});

/** POST /test-email の応答(成功時。失敗時は 500 で {success:false,message} になり、検査の対象外) */
export const mailTestEmailResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
});

/** POST /upload-file の応答 */
export const mailUploadFileResponseSchema = v.object({
  success: v.literal(true),
  path: v.string(),
});

/** DELETE /report-template/:documentTypeId の応答 */
export const mailReportTemplateDeleteResponseSchema = v.object({
  success: v.literal(true),
});
