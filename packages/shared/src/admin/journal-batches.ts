import * as v from "valibot";

// 仕訳バッチの訂正(POST /api/admin/journal-batches/:id/correct)の応答の定義。
// 成功時は { success: true, message } に、起票された反対仕訳・訂正仕訳のバッチIDを加えた形。
export const correctJournalBatchResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  reversalBatchId: v.string(),
  correctionBatchId: v.string(),
});

export type CorrectJournalBatchResponse = v.InferOutput<typeof correctJournalBatchResponseSchema>;
