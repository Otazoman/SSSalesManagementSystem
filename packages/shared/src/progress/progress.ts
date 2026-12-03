import * as v from "valibot";

// 進捗確認(progress)の書き込み API の応答(TSK-019 段階D)

// 工程ごとの既定担当の一括保存・案件×工程の個別割当の応答(成功時は { success: true } だけ)
export const progressSuccessResponseSchema = v.object({
  success: v.literal(true),
});

// 工程ごとの既定担当のCSV一括インポートの応答(CSVに含まれる工程の件数)
export const stageOwnersCsvImportResponseSchema = v.object({
  success: v.literal(true),
  updated: v.number(),
  cleared: v.number(),
  message: v.string(),
});
