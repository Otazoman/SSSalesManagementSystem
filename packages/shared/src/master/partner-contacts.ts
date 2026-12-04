import * as v from "valibot";
import { paginationMetaSchema } from "./units";

// 取引先担当者マスタの shared 定義(応答と一覧の検索条件)。
// 単体登録・更新の入力チェックは backend の partner-contacts.schema.ts に残す(documentTypes の選択肢が
// report-renderer の帳票種別に依存し、shared から report-renderer を読めないため)。

// 一覧の検索条件(GET /api/partner-contacts の query)。page/limit は handler が c.req.query() で読む(OpenAPI の説明用)
export const partnerContactsQuerySchema = v.object({
  partnerId: v.optional(v.string()),
  name: v.optional(v.string()),
  status: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の repository は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 担当者1件(DB の partner_contacts 行 + メールで送る帳票 documentTypes。監査列を含む)
export const partnerContactRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  contactType: v.string(),
  internalUserId: v.nullable(v.string()),
  name: v.nullable(v.string()),
  email: v.nullable(v.string()),
  phone: v.nullable(v.string()),
  fax: v.nullable(v.string()),
  departmentName: v.nullable(v.string()),
  isEmailTarget: v.boolean(),
  memo: v.nullable(v.string()),
  status: v.string(),
  documentTypes: v.array(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/partner-contacts)
export const partnerContactListResponseSchema = v.union([
  v.array(partnerContactRecordSchema),
  v.object({
    data: v.array(partnerContactRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 単体登録の応答(POST /api/partner-contacts/register)
export const registerPartnerContactResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  status: v.string(),
  id: v.string(),
});

export type PartnerContactsQuery = v.InferOutput<typeof partnerContactsQuerySchema>;
/** JSON で受け取る担当者1件(frontend が使う型) */
export type PartnerContactRecord = v.InferInput<typeof partnerContactRecordSchema>;
/** backend の repository が返す担当者1件(DB の行。日時は Date) */
export type PartnerContactRecordRow = v.InferOutput<typeof partnerContactRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type PartnerContactListResponse = v.InferInput<typeof partnerContactListResponseSchema>;
