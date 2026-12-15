import * as v from "valibot";
import { requiredString } from "../validation/common-schema";
import { paginationMetaSchema } from "./units";

// 取引先マスタの入力チェック・応答の定義は packages/shared/src/master/partners.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。

// 取引先の状態(partners.status・画面の選択肢・CSV 取込の許容値)
export const PARTNER_STATUSES = ["active", "temporary", "suspended"] as const;


// 数値項目：null, undefined, 空文字(""), 欠落キー が来たら自動的に 0 (number) に変換
const numberWithDefault = v.pipe(
  v.unknown(),
  v.transform((val) => {
    if (val === null || val === undefined || val === "") return 0;
    const num = Number(val);
    return Number.isNaN(num) ? 0 : num;
  }),
);

// 文字列項目：null, undefined, 空文字(""), 欠落キー が来たら null に変換
const nullableString = v.pipe(
  v.unknown(),
  v.transform((val) => {
    if (val === null || val === undefined) return null;
    const str = String(val).trim();
    return str === "" ? null : str;
  }),
);

// 日付項目：JSON経由では文字列で届くため、DBのtimestampカラム(Dateインスタンス必須)に
// 合わせてここで変換する。null, undefined, 空文字、不正な日付文字列は null に変換。
// (contractDate/contractValidToがlooseObjectの型未宣言フィールドとして生の文字列のまま
// repositoryへ渡り、drizzleのtimestampマッパーで"e.getTime is not a function"としてcrash
// していた不具合の修正。partners.adapter.tsのapplyApproved()では元々同様の変換をしていた)
const nullableDate = v.pipe(
  v.unknown(),
  v.transform((val) => {
    if (val === null || val === undefined || val === "") return null;
    const date = val instanceof Date ? val : new Date(val as string | number);
    return Number.isNaN(date.getTime()) ? null : date;
  }),
);

// 添付ファイル用のスキーマ定義
export const attachmentSchema = v.object({
  id: v.optional(nullableString),
  fileName: requiredString("ファイル名は必須です"),
  storageType: v.optional(nullableString), // "R2" | "URL" 等
  attachmentR2Path: v.optional(nullableString),
  externalUrl: v.optional(nullableString),
  fileType: v.optional(nullableString), // "OTHER" 等
});

// ファームバンキング: 振込先口座用のスキーマ定義(全銀「総合振込」フォーマット生成に使う)
export const bankAccountSchema = v.object({
  id: v.optional(nullableString),
  bankName: requiredString("銀行名は必須です"),
  bankCode: v.optional(nullableString),
  branchName: requiredString("支店名は必須です"),
  branchCode: v.optional(nullableString),
  accountType: v.optional(nullableString), // "ORDINARY"(普通) | "CURRENT"(当座)
  accountNumber: requiredString("口座番号は必須です"),
  accountHolderName: requiredString("受取人名(カナ)は必須です"),
  isDefault: v.optional(v.boolean(), false),
  memo: v.optional(nullableString),
});

// 候補検索・一覧の絞り込み(types パラメータ)で指定できる種別。
// WAREHOUSE(倉庫の取引先)は、履歴・検索の絞り込みで「全種別」を選んだ時に含まれるよう、許容値にも入れる(入力の欄の候補には frontend 側で出さない)。
export const PARTNER_SEARCH_TYPES = ["CUSTOMER", "SUPPLIER", "BOTH", "PROSPECT", "WAREHOUSE"] as const;

export const querySchema = v.object({
  id: v.optional(nullableString),
  name: v.optional(nullableString),
  nameMode: v.optional(nullableString), // "partial" | "exact"
  type: v.optional(nullableString), // "CUSTOMER" | "SUPPLIER" | "BOTH"
  // 候補検索用: 取引先コード・取引先名に含まれる(他の条件と AND)
  keyword: v.optional(nullableString),
  // 候補検索用: カンマ区切りの種別(PARTNER_SEARCH_TYPES のいずれか)。type と併用時は AND
  types: v.optional(nullableString),
  status: v.optional(nullableString), // "active" | "temporary" | "suspended" | "all"
  // 候補検索用: カンマ区切りの状態(active・temporary・suspended のいずれか。status と併用時は AND)
  statuses: v.optional(nullableString),
  sortBy: v.optional(nullableString),
  sortOrder: v.optional(nullableString),
  // page/limit は handler が c.req.query() で読む(OpenAPI の説明用。未指定なら配列、指定時は {data,pagination})
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
});

// 追加要望L-4-a: 適格事業者番号(T+13桁の数字)・法人番号(13桁の数字)。空文字/null=未登録
const qualifiedInvoiceNumberSchema = v.nullable(
  v.pipe(
    v.string(),
    v.trim(),
    v.check((s) => s === "" || /^T\d{13}$/.test(s), "適格事業者番号は「T」+13桁の数字で入力してください"),
  ),
);
const corporateNumberSchema = v.nullable(
  v.pipe(
    v.string(),
    v.trim(),
    v.check((s) => s === "" || /^\d{13}$/.test(s), "法人番号は13桁の数字で入力してください"),
  ),
);

export const createPartnerSchema = v.looseObject({
  // マスタコード自動採番: 未入力(null)の場合はサービス層でmaster_code_formatsの設定に基づき自動採番する
  id: v.optional(nullableString),
  name: requiredString("取引先名は必須です"),
  type: requiredString("種別は必須です"),
  postalCode: v.optional(nullableString),
  address: v.optional(nullableString),
  phone: v.optional(nullableString),
  fax: v.optional(nullableString),
  creditLimit: v.optional(numberWithDefault),
  closingDay: v.optional(numberWithDefault),
  paymentMonthOffset: v.optional(numberWithDefault),
  paymentDay: v.optional(numberWithDefault),
  paymentMethod: v.optional(nullableString),
  qualifiedInvoiceNumber: v.optional(qualifiedInvoiceNumberSchema),
  corporateNumber: v.optional(corporateNumberSchema),
  status: requiredString("ステータスは必須です"),
  memo: v.optional(nullableString),
  contractDate: v.optional(nullableDate),
  contractValidTo: v.optional(nullableDate),
  attachments: v.optional(v.array(attachmentSchema)), // ➕ 追加
  bankAccounts: v.optional(v.array(bankAccountSchema)), // ファームバンキング用口座
});

export const updatePartnerSchema = v.looseObject({
  name: requiredString("取引先名は必須です"),
  type: requiredString("種別は必須です"),
  postalCode: v.optional(nullableString),
  address: v.optional(nullableString),
  phone: v.optional(nullableString),
  fax: v.optional(nullableString),
  creditLimit: v.optional(numberWithDefault),
  closingDay: v.optional(numberWithDefault),
  paymentMonthOffset: v.optional(numberWithDefault),
  paymentDay: v.optional(numberWithDefault),
  paymentMethod: v.optional(nullableString),
  qualifiedInvoiceNumber: v.optional(qualifiedInvoiceNumberSchema),
  corporateNumber: v.optional(corporateNumberSchema),
  // DB の partners.status・画面の選択肢・CSV 取込と同じ3つだけ受け付ける
  status: v.picklist(PARTNER_STATUSES, "ステータスは active・temporary・suspended のいずれかを指定してください"),
  memo: v.optional(nullableString),
  contractDate: v.optional(nullableDate),
  contractValidTo: v.optional(nullableDate),
  attachments: v.optional(v.array(attachmentSchema)), // ➕ 追加
  bankAccounts: v.optional(v.array(bankAccountSchema)), // ファームバンキング用口座
});

export type CreatePartnerInput = v.InferOutput<typeof createPartnerSchema>;
export type UpdatePartnerInput = v.InferOutput<typeof updatePartnerSchema>;
export type QueryInput = v.InferOutput<typeof querySchema>;
export type AttachmentInput = v.InferOutput<typeof attachmentSchema>;
export type BankAccountInput = v.InferOutput<typeof bankAccountSchema>;

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の repository は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 添付ファイル1件(DB の partner_attachments 行。監査列は無い)
export const partnerAttachmentRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  fileName: v.string(),
  storageType: v.string(),
  attachmentR2Path: v.nullable(v.string()),
  externalUrl: v.nullable(v.string()),
  fileType: v.string(),
  uploadedById: v.string(),
  uploadedAt: jsonDateTime,
});

// 振込先口座1件(DB の partner_bank_accounts 行。監査列を含む)
export const partnerBankAccountRecordSchema = v.object({
  id: v.string(),
  partnerId: v.string(),
  bankName: v.string(),
  bankCode: v.nullable(v.string()),
  branchName: v.string(),
  branchCode: v.nullable(v.string()),
  accountType: v.string(),
  accountNumber: v.string(),
  accountHolderName: v.string(),
  isDefault: v.boolean(),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 取引先1件(DB の partners 行 + 添付ファイル attachments + 振込先口座 bankAccounts。監査列を含む)
export const partnerRecordSchema = v.object({
  id: v.string(),
  name: v.string(),
  type: v.string(),
  postalCode: v.nullable(v.string()),
  address: v.nullable(v.string()),
  phone: v.nullable(v.string()),
  fax: v.nullable(v.string()),
  creditLimit: v.number(),
  closingDay: v.nullable(v.number()),
  paymentMonthOffset: v.nullable(v.number()),
  paymentDay: v.nullable(v.number()),
  paymentMethod: v.nullable(v.string()),
  qualifiedInvoiceNumber: v.nullable(v.string()),
  corporateNumber: v.nullable(v.string()),
  antiSocialCheckStatus: v.nullable(v.string()),
  antiSocialCheckMemo: v.nullable(v.string()),
  contractDate: v.nullable(jsonDateTime),
  contractValidTo: v.nullable(jsonDateTime),
  status: v.string(),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
  attachments: v.array(partnerAttachmentRecordSchema),
  bankAccounts: v.array(partnerBankAccountRecordSchema),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/partners)
export const partnerListResponseSchema = v.union([
  v.array(partnerRecordSchema),
  v.object({
    data: v.array(partnerRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 取引先の一括取得の応答(GET /api/partners/by-ids): 一覧と同じ形の配列
export const partnerByIdsResponseSchema = v.array(partnerRecordSchema);

// 新規登録の応答(POST /api/partners/register)
export const registerPartnerResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.string(),
});

/** JSON で受け取る取引先1件(frontend が使う型) */
export type PartnerRecord = v.InferInput<typeof partnerRecordSchema>;
/** backend の repository が返す取引先1件(DB の行。日時は Date) */
export type PartnerRecordRow = v.InferOutput<typeof partnerRecordSchema>;

// 添付ファイルアップロードの応答(POST /upload)。成功時は { success, fileName, attachmentR2Path }
export const attachmentUploadResponseSchema = v.object({
  success: v.literal(true),
  fileName: v.string(),
  attachmentR2Path: v.string(),
});
