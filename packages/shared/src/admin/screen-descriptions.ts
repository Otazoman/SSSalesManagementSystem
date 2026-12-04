import * as v from "valibot";

// 画面の説明(各画面の見出しが読み込む)の応答の定義(backend の応答・frontend の型が同じ定義を使う)

const screenDescriptionResponseSchema = v.object({
  path: v.string(),
  descriptionHtml: v.string(),
  updatedBy: v.string(),
  updatedAt: v.string(),
});

/** GET / の応答(全件) */
export const screenDescriptionListResponseSchema = v.array(screenDescriptionResponseSchema);

/** PUT / の応答(保存した説明) */
export const screenDescriptionResponseItemSchema = screenDescriptionResponseSchema;

/** POST /preview の応答 */
export const screenDescriptionPreviewResponseSchema = v.object({
  html: v.string(),
});

/** DELETE / の応答 */
export const screenDescriptionDeleteResponseSchema = v.object({
  success: v.literal(true),
});
