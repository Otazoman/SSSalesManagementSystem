// 取引先マスタの入力チェック・応答の定義は packages/shared/src/master/partners.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  PARTNER_STATUSES,
  PARTNER_SEARCH_TYPES,
  attachmentSchema,
  bankAccountSchema,
  querySchema,
  createPartnerSchema,
  updatePartnerSchema,
  partnerRecordSchema,
  partnerListResponseSchema,
  partnerByIdsResponseSchema,
  registerPartnerResponseSchema,
} from "shared/master/partners";
export type {
  CreatePartnerInput,
  UpdatePartnerInput,
  QueryInput,
  AttachmentInput,
  BankAccountInput,
} from "shared/master/partners";
