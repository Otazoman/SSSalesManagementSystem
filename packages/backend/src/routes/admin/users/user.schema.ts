// ユーザーマスタ・パスワードの入力チェック・一覧の応答の定義は packages/shared/src/admin/users.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・service・password.service)を変えないための再公開。
export {
  userRelationSchema,
  setupAdminSchema,
  userListQuerySchema,
  registerUserSchema,
  updateUserSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordViaTokenSchema,
  userIdParamSchema,
  userRecordSchema,
  userListResponseSchema,
  userIdsQuerySchema,
  userByIdsResponseSchema,
} from "shared/admin/users";
export type {
  SetupAdminInput,
  UserListQueryInput,
  RegisterUserInput,
  UpdateUserInput,
  ChangePasswordInput,
  ForgotPasswordInput,
  ResetPasswordViaTokenInput,
} from "shared/admin/users";
