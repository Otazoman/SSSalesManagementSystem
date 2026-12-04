import * as v from "valibot";

// ユーザーごとの表示設定(色・ダークモード)の応答の定義(GET / と PUT / で共通)
// 値の許可リストは backend の user-preferences.schema.ts(THEME_MODES・ACCENT_COLORS)が持つ。応答は保存済みの文字列をそのまま検査する

export const userPreferencesResponseSchema = v.object({
  themeMode: v.string(),
  accentColor: v.string(),
});
