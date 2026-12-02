// 会社設定でコードフォーマットを種別ごとに設定できるマスタの一覧(backend の採番と、画面の会社設定で同じものを使う)。
// 伝票の一覧(platform/id/document-types.ts)とは別。マスタは性質上ルール採番になじむものだけを対象にしている
// (単位・勘定科目・税区分・部署・ロケーションは対象外。ユーザー確認済み)。
export interface MasterTypeDefinition {
  key: string;
  label: string;
  defaultPrefix: string;
}

export const MASTER_TYPES: MasterTypeDefinition[] = [
  { key: "partners", label: "取引先", defaultPrefix: "PT" },
  { key: "partner_contacts", label: "取引先担当者", defaultPrefix: "PC" },
  { key: "products", label: "品目", defaultPrefix: "PRD" },
  { key: "warehouses", label: "倉庫", defaultPrefix: "WH" },
  { key: "projects", label: "プロジェクト", defaultPrefix: "PJ" },
  { key: "business_locations", label: "営業拠点", defaultPrefix: "BL" },
];
