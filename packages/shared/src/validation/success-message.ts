import * as v from "valibot";

// TSK-019 段階D: 削除・CSV取込など、成功時に { success: true, message } だけを返す API の応答の形。
// 2xx の応答だけを検査する(失敗時の { success: false, message } は検査の対象外)。
export const successMessageResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
});

export type SuccessMessageResponse = v.InferOutput<typeof successMessageResponseSchema>;

// 登録系の応答: 成功時に { success: true, message, id }(作成した ID を返す)
export const successIdMessageResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  id: v.string(),
});

export type SuccessIdMessageResponse = v.InferOutput<typeof successIdMessageResponseSchema>;
