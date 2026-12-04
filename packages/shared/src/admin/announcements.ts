import * as v from "valibot";

// お知らせ(ダッシュボード)の応答の定義(backend の応答・frontend の型が同じ定義を使う)
// 応答の日時・日付は文字列(JSON)のまま。backend の toAnnouncement が返す形と一致させる

const announcementResponseSchema = v.object({
  id: v.string(),
  title: v.string(),
  body: v.string(),
  publishDate: v.string(),
  endDate: v.nullable(v.string()),
  isImportant: v.boolean(),
  isPublished: v.boolean(),
  createdBy: v.string(),
  createdAt: v.string(),
  updatedBy: v.string(),
  updatedAt: v.string(),
});

/** GET /active・GET / の応答(配列) */
export const announcementListResponseSchema = v.array(announcementResponseSchema);

/** POST /register・PUT /:id の応答(作成・更新後のお知らせ) */
export const announcementResponseItemSchema = announcementResponseSchema;

/** POST /preview の応答 */
export const announcementPreviewResponseSchema = v.object({
  html: v.string(),
});

/** DELETE /:id の応答 */
export const announcementDeleteResponseSchema = v.object({
  success: v.literal(true),
});
