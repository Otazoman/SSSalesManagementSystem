// 勘定科目マスタの入力チェック・応答の定義は packages/shared/src/master/accounts.ts に1か所だけ置く
// (API の説明書(/api/openapi.json)・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service)を変えないための再公開。
export {
  AccountStatusSchema,
  GetAccountsQuerySchema,
  RegisterAccountBodySchema,
  UpdateAccountBodySchema,
  CodeParamSchema,
  accountRecordSchema,
  accountListResponseSchema,
  registerAccountResponseSchema,
} from "shared/master/accounts";
export type {
  GetAccountsQuery,
  RegisterAccountInput,
  UpdateAccountInput,
  AccountRecordRow,
} from "shared/master/accounts";
