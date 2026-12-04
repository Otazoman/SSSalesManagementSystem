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

// 仕訳起票イベント(outbox)1件(DB の journal_posting_events 行)。一覧(GET /api/admin/journal-posting-events)は直近200件を配列で返す
const journalPostingEventRecordSchema = v.object({
  id: v.string(),
  sourceType: v.string(),
  sourceRefId: v.string(),
  eventType: v.string(),
  payload: v.string(),
  status: v.string(),
  postedBatchId: v.nullable(v.string()),
  retryCount: v.number(),
  errorMessage: v.nullable(v.string()),
  requestedById: v.string(),
  requestedAt: v.string(),
  postedAt: v.nullable(v.string()),
});

export const journalPostingEventListResponseSchema = v.array(journalPostingEventRecordSchema);
