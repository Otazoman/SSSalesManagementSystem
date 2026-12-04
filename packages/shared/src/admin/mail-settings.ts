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

// 帳票メール設定の一覧(GET /・GET /r2-explorer)の応答の定義(TSK-019 段階D)
// GET / は page/limit 未指定時は配列、指定時は {data, pagination}(backend の listTemplates 相当)

const mailTemplateSettingSchema = v.object({
  id: v.string(),
  name: v.string(),
  smtpFrom: v.nullable(v.string()),
  ccAddress: v.nullable(v.string()),
  bccAddress: v.nullable(v.string()),
  subjectTemplate: v.string(),
  bodyTemplate: v.string(),
  reportTemplatePath: v.nullable(v.string()),
  reportLayoutPath: v.nullable(v.string()),
  reportLayoutStatus: v.nullable(v.picklist(["PENDING", "READY", "FAILED"])),
  reportLayoutError: v.nullable(v.string()),
  fileNamePrefix: v.nullable(v.string()),
  updatedAt: v.string(),
  updatedBy: v.nullable(v.string()),
});

const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

/** GET / の応答(page/limit 未指定: 配列 / 指定時: {data, pagination}) */
export const mailTemplateListResponseSchema = v.union([
  v.array(mailTemplateSettingSchema),
  v.object({
    data: v.array(mailTemplateSettingSchema),
    pagination: paginationMetaSchema,
  }),
]);

const mailR2FolderItemSchema = v.object({
  name: v.string(),
  path: v.string(),
  type: v.literal("folder"),
});

const mailR2FileItemSchema = v.object({
  name: v.string(),
  path: v.string(),
  type: v.literal("file"),
  size: v.number(),
  contentType: v.string(),
});

/** GET /r2-explorer の応答(フォルダ・ファイル一覧。ファイルの更新日時は含まない) */
export const mailR2ExplorerResponseSchema = v.object({
  currentPrefix: v.string(),
  parentPrefix: v.nullable(v.string()),
  items: v.array(v.union([mailR2FolderItemSchema, mailR2FileItemSchema])),
});
