import * as v from "valibot";

// 仕訳起票イベント(outbox)の再転記の応答の定義。失敗時も HTTP 200 で success:false を返す(2xx を検査するため union)
export const journalPostingRetryResponseSchema = v.union([
  v.object({
    success: v.literal(true),
    message: v.string(),
  }),
  v.object({
    success: v.literal(false),
    message: v.string(),
  }),
]);
