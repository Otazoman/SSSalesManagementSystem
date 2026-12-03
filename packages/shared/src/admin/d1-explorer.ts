import * as v from "valibot";

// D1参照・編集(d1-explorer)の応答の定義(backend の応答・frontend の型が同じ定義を使う)

/** POST /rows/update・POST /rows/delete の応答(成功時。changes は変更・削除した行数) */
export const d1RowWriteResponseSchema = v.object({
  success: v.literal(true),
  changes: v.number(),
});
