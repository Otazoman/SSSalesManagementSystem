import * as v from "valibot";
import { PROGRESS_STAGE_KEYS } from "./progress";

// 伝票の「完了/進行中」の手動設定 API の応答(TSK-019 段階D の続き)。forcedState=null は自動判定に戻した状態

const forcedStateSchema = v.nullable(v.picklist(["COMPLETED", "IN_PROGRESS"]));

// GET /:stage/:id の応答
export const documentCompletionGetResponseSchema = v.object({
  stageKey: v.picklist(PROGRESS_STAGE_KEYS),
  documentId: v.string(),
  forcedState: forcedStateSchema,
});

// PUT /:stage/:id の応答(保存した内容をそのまま返す)
export const documentCompletionSetResponseSchema = v.object({
  success: v.literal(true),
  stageKey: v.picklist(PROGRESS_STAGE_KEYS),
  documentId: v.string(),
  forcedState: forcedStateSchema,
});
