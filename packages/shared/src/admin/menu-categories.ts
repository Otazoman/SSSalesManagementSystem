// メニューのカテゴリ(キー・見出し・表示順)の唯一の定義。
// カテゴリを追加する場合は、この配列に1件追加する(並んでいる順がメニューの表示順になる)。
// backend の画面マスタ(constants/screens.ts)・permissions の応答の定義・frontend のメニュー構築がここを参照する。
export const MENU_CATEGORIES = [
  { key: "apply_approve", label: "申請・承認" },
  { key: "daily_work", label: "日常業務" },
  { key: "analytics", label: "分析" },
  { key: "accounting", label: "経理・統制" },
  { key: "business_master", label: "業務マスタ設定" },
  { key: "system_master", label: "基本マスタ設定" },
  { key: "log", label: "ログ" },
] as const;

// カテゴリのキーの一覧(v.picklist に渡せる形。表示順と同じ)
export const MENU_CATEGORY_KEYS = MENU_CATEGORIES.map((c) => c.key);

// カテゴリのキーの型(例: "apply_approve" | "daily_work" | ...)
export type MenuCategory = (typeof MENU_CATEGORIES)[number]["key"];
