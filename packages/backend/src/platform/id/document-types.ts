// 伝票番号の対象一覧は packages/shared/src/id/document-types.ts に1つだけ置く(frontend の会社設定と共有)。
// ここは backend 側の import 先を変えないための再エクスポート。
export { DOCUMENT_TYPES } from "shared/id/document-types";
export type { DocumentTypeDefinition } from "shared/id/document-types";
