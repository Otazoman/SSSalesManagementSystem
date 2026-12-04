import * as v from "valibot";
import { requiredString } from "../../../platform/validation/common-schema";
import { partnerContactDocumentTypeSchema } from "../../../constants/contact-document-types";

// V-5: メールで送る帳票。作成時に省略すると、isEmailTargetがtrueなら全帳票・falseなら送らない設定にする
// (旧クライアント・CSVとの互換)。更新時に省略すると既存の設定を変えない。空配列は「どの帳票も送らない」
const documentTypesSchema = v.optional(v.array(partnerContactDocumentTypeSchema));

// 検索クエリ用スキーマ・応答の定義は packages/shared/src/master/partner-contacts.ts に置く(ここは再公開)。
// 単体登録・更新の入力チェック(下の createContactSchema・updateContactSchema)は、documentTypes の選択肢が
// report-renderer の帳票種別に依存するため、ここに残す。
import { partnerContactsQuerySchema } from "shared/master/partner-contacts";

export {
  partnerContactsQuerySchema,
  partnerContactsQuerySchema as querySchema,
  partnerContactRecordSchema,
  partnerContactListResponseSchema,
  registerPartnerContactResponseSchema,
} from "shared/master/partner-contacts";

// 単体登録用スキーマ
export const createContactSchema = v.object({
  // マスタコード自動採番: 未入力(null)の場合はサービス層でmaster_code_formatsの設定に基づき自動採番する
  id: v.optional(v.nullable(v.string())),
  partnerId: requiredString("取引先IDは必須です"),
  contactType: requiredString("連絡先種別は必須です"),
  internalUserId: v.nullable(v.string()),
  name: v.nullable(v.string()),
  email: v.nullable(
    v.pipe(v.string(), v.email("不正なメールアドレス形式です")),
  ),
  phone: v.nullable(v.string()),
  fax: v.nullable(v.string()),
  departmentName: v.nullable(v.string()),
  isEmailTarget: v.boolean(),
  documentTypes: documentTypesSchema,
  memo: v.nullable(v.string()),
});

// 更新用スキーマ（ID以外の項目）
export const updateContactSchema = v.object({
  partnerId: requiredString("取引先IDは必須です"),
  contactType: requiredString("連絡先種別は必須です"),
  internalUserId: v.nullable(v.string()),
  name: v.nullable(v.string()),
  email: v.nullable(
    v.pipe(v.string(), v.email("不正なメールアドレス形式です")),
  ),
  phone: v.nullable(v.string()),
  fax: v.nullable(v.string()),
  departmentName: v.nullable(v.string()),
  isEmailTarget: v.boolean(),
  documentTypes: documentTypesSchema,
  memo: v.nullable(v.string()),
  status: v.picklist(["active", "temporary", "suspended"], "ステータスは active・temporary・suspended のいずれかを指定してください"),
});

export type CreateContactInput = v.InferOutput<typeof createContactSchema>;
export type UpdateContactInput = v.InferOutput<typeof updateContactSchema>;
export type QueryInput = v.InferOutput<typeof partnerContactsQuerySchema>;
