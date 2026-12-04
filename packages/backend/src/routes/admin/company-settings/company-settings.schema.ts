import * as v from "valibot";
import { UpdateCompanySettingsSchema } from "shared/admin/company-settings";

// 会社設定の入力チェックの定義は packages/shared/src/admin/company-settings.ts に1か所だけ置く
// (PUT の入力チェックと、その型)。ここは既存の読み込み先(index・service)を変えないための再公開。
export { UpdateCompanySettingsSchema } from "shared/admin/company-settings";
export type { UpdateCompanySettingsInput } from "shared/admin/company-settings";

// POST: テストメール送信用スキーマ
export const SendTestEmailSchema = v.object({
  toEmail: v.pipe(
    v.string(),
    v.email("有効なメールアドレス形式で入力してください"),
  ),
  settings: UpdateCompanySettingsSchema,
});

export type SendTestEmailInput = v.InferOutput<typeof SendTestEmailSchema>;
