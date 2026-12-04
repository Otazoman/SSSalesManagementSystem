import * as v from "valibot";
import { paginationMetaSchema } from "./units";

// 勘定科目マスタの入力チェック・応答の定義(backend の入力チェック・service の型・frontend の型が同じ定義を使う)

// ---- 入力 ----
// ステータス: DB の accounts.status・画面の選択肢・CSV 取込と同じ3つだけ受け付ける
export const AccountStatusSchema = v.picklist(
  ["temporary", "active", "suspended"],
  "ステータスは temporary・active・suspended のいずれかを指定してください",
);

// GET / 検索クエリ(page/limit は一覧の形の切り替えに使う。検索条件の検証には使わない)
export const GetAccountsQuerySchema = v.object({
  code: v.optional(v.string()),
  name: v.optional(v.string()),
  status: v.optional(v.string()),
  sortBy: v.optional(v.string()),
  sortOrder: v.optional(v.string()),
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
});

// POST /register 登録ボディ
export const RegisterAccountBodySchema = v.object({
  code: v.pipe(v.string(), v.minLength(1, "コードは必須です")),
  name: v.pipe(v.string(), v.minLength(1, "名称は必須です")),
  externalMappingCode: v.optional(v.nullable(v.string())),
  memo: v.optional(v.nullable(v.string())),
});

// PUT /:code 更新ボディ
export const UpdateAccountBodySchema = v.object({
  name: v.pipe(v.string(), v.minLength(1, "名称は必須です")),
  externalMappingCode: v.optional(v.nullable(v.string())),
  status: v.optional(AccountStatusSchema),
  memo: v.optional(v.nullable(v.string())),
});

// パラメータ (:code)
export const CodeParamSchema = v.object({
  code: v.string(),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 勘定科目マスタ1件(DB の accounts 行。監査列を含む)
export const accountRecordSchema = v.object({
  code: v.string(),
  name: v.string(),
  externalMappingCode: v.nullable(v.string()),
  status: v.picklist(["temporary", "active", "suspended"]),
  memo: v.nullable(v.string()),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/accounts)
export const accountListResponseSchema = v.union([
  v.array(accountRecordSchema),
  v.object({
    data: v.array(accountRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 新規登録の応答(POST /api/accounts/register)。status は承認機能の有効/無効で決まる初期状態
export const registerAccountResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  status: v.string(),
});

export type RegisterAccountInput = v.InferOutput<typeof RegisterAccountBodySchema>;
export type UpdateAccountInput = v.InferOutput<typeof UpdateAccountBodySchema>;
export type GetAccountsQuery = v.InferOutput<typeof GetAccountsQuerySchema>;
/** JSON で受け取る勘定科目1件(frontend が使う型) */
export type AccountRecord = v.InferInput<typeof accountRecordSchema>;
/** backend の service が返す勘定科目1件(DB の行。日時は Date) */
export type AccountRecordRow = v.InferOutput<typeof accountRecordSchema>;
