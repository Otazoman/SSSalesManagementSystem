// preview-specs.ts の型(承認のプレビューの設定で使う)。preview-specs.ts から再エクスポートする。

export type PreviewRef =
  | "partner"
  | "warehouse"
  | "location"
  | "item"
  | "unit"
  | "account"
  | "taxCategory"
  | "project"
  | "employee"
  | "user"
  | "department"
  | "businessLocation";

export interface PreviewFieldSpec {
  label: string;
  format?: "text" | "currency" | "number" | "date" | "boolean" | "multiline" | "list";
  /** 番号の項目。backend が引いた名前(displayNames)を「名前(番号)」で出す */
  ref?: PreviewRef;
  /** コードの値を日本語にする(例: 入力の種類) */
  options?: Record<string, string>;
}

export interface PreviewSpec {
  /** backend の schema のエクスポート名(漏れを確かめるテストで使う) */
  table: string;
  header: Record<string, PreviewFieldSpec>;
  /** 表示しない項目 → 理由 */
  hidden: Record<string, string>;
  items?: {
    table: string;
    columns: Record<string, PreviewFieldSpec>;
    hidden: Record<string, string>;
  };
}
