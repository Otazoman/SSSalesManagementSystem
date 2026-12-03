import * as v from "valibot";
import { requiredTrimmedString } from "../validation/common-schema";

// DEDUP-BE-09で発見した抜け穴の修正: trimしてから空文字チェックする順序に統一
//    (旧: 空文字チェック→trim だと、空白のみの入力が必須チェックを一旦通過してしまっていた)

// 新規登録用ボディ
export const createUnitSchema = v.object({
  code: v.pipe(
    v.string(),
    v.transform((val) => val.trim()),
    v.nonEmpty("単位コードは必須です。"),
    v.transform((val) => val.toUpperCase()),
  ),
  name: requiredTrimmedString("単位名は必須です。"),
});

// 更新用ボディ
export const updateUnitSchema = v.object({
  name: requiredTrimmedString("単位名は必須です。"),
  // DB の units.status・画面の選択肢・CSV 取込と同じ3つだけ受け付ける
  status: v.picklist(["active", "temporary", "suspended"], "ステータスは active・temporary・suspended のいずれかを指定してください"),
});

// ---- 応答 ----
// 日時は JSON では ISO 文字列で届く(frontend は v.InferInput の string)。backend の service は DB の Date のまま返す
// (v.InferOutput の Date)。1つの定義から、両方の型を取る。
const jsonDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// 単位マスタ1件(DB の units 行。監査列を含む)
export const unitRecordSchema = v.object({
  code: v.string(),
  name: v.string(),
  status: v.string(),
  createdBy: v.string(),
  createdAt: jsonDateTime,
  updatedBy: v.string(),
  updatedAt: jsonDateTime,
});

// 一覧の query(OpenAPI の説明用)。handler は c.req.query() で読む。page/limit は両方未指定なら配列、指定時は {data,pagination}
export const unitListQuerySchema = v.object({
  page: v.optional(v.string()),
  limit: v.optional(v.string()),
});

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const paginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧: page/limit 未指定時は配列、指定時は {data, pagination}(GET /api/units)
export const unitListResponseSchema = v.union([
  v.array(unitRecordSchema),
  v.object({
    data: v.array(unitRecordSchema),
    pagination: paginationMetaSchema,
  }),
]);

// 新規登録の応答(POST /api/units/register)。status は承認機能の有効/無効で決まる初期状態
export const registerUnitResponseSchema = v.object({
  success: v.boolean(),
  message: v.string(),
  status: v.string(),
});

export type CreateUnitInput = v.InferOutput<typeof createUnitSchema>;
export type UpdateUnitInput = v.InferOutput<typeof updateUnitSchema>;
/** JSON で受け取る単位1件(frontend が使う型) */
export type UnitRecord = v.InferInput<typeof unitRecordSchema>;
/** backend の service が返す単位1件(DB の行。日時は Date) */
export type UnitRecordRow = v.InferOutput<typeof unitRecordSchema>;
/** JSON で受け取る一覧の応答(frontend が使う型) */
export type UnitListResponse = v.InferInput<typeof unitListResponseSchema>;
/** backend の service が返す {data, pagination}(日時は Date) */
export type UnitPageRow = { data: UnitRecordRow[]; pagination: v.InferOutput<typeof paginationMetaSchema> };
