import * as v from "valibot";

// 商談(deals)・見込客担当者の書き込み API の応答(TSK-019 段階D)
// 成功時の形。失敗時の { success: false, message } は検査の対象外(2xx だけを検査する)。

// 登録・更新(見込客担当者・商談)の応答: 作成・更新した ID と成功メッセージ
export const dealIdMessageResponseSchema = v.object({
  success: v.literal(true),
  id: v.string(),
  message: v.string(),
});

// 削除・タスクの完了切替・添付の削除の応答
export const dealMessageResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
});

// 添付ファイルのアップロードの応答
export const dealAttachmentUploadResponseSchema = v.object({
  success: v.literal(true),
  id: v.string(),
  fileName: v.string(),
  message: v.string(),
});

// 商談CSV一括インポートの応答(新規・更新の件数)
export const dealsCsvImportResponseSchema = v.object({
  success: v.literal(true),
  created: v.number(),
  updated: v.number(),
  message: v.string(),
});
