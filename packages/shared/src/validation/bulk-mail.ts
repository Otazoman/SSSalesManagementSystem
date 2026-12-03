import * as v from "valibot";

// 一括メール送信(bulk-send-email)の応答(TSK-019 段階D)。送信の予約の結果を、件ごとに返す
export const bulkMailResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  results: v.array(
    v.object({
      id: v.string(),
      status: v.picklist(["PENDING", "FAILED"]),
      error: v.optional(v.string()),
    }),
  ),
});
