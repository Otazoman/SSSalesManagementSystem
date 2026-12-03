import * as v from "valibot";

// 伝票(売買・在庫)の応答の共通部品(TSK-019 段階D)。日時は JSON では ISO 文字列で届くため、string を Date に変換して受ける
// (frontend は v.InferInput の string、backend の service は DB の Date の型)。

export const documentDateTime = v.pipe(
  v.string(),
  v.transform((val) => new Date(val)),
);

// ページ情報(platform/http/pagination.ts の PaginationMeta)
export const documentPaginationMetaSchema = v.object({
  page: v.number(),
  limit: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

// 一覧の応答(常に {data, pagination})
export function documentListResponseSchema<TRecord extends v.GenericSchema>(recordSchema: TRecord) {
  return v.object({
    data: v.array(recordSchema),
    pagination: documentPaginationMetaSchema,
  });
}
