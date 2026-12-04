// ==========================================================================
// schema-biz-*.ts: 業務トランザクション & 承認申請履歴
//
// 責務:
//   - 旧 schema-biz.ts を分野ごとに分けたファイル群。販売(見積・受注・売上)、購買申請、発注、
//     入出庫・在庫の動き、在庫の調整、仕入、請求、支払、承認申請の履歴(masterApprovalRequests等)、
//     会計・メールの様式、進捗のテーブル本体を持つ
//   - 承認フローの「仕組み」自体は schema-workflow.ts が持つ。ここはその「実行結果・履歴」
//
// 他ファイルとの関係:
//   - schema-core.ts: 参照先マスタ(partners/items/accounts等)
//   - schema-workflow.ts: 承認フローの汎用エンジン定義(approvalFlows等)
//
// 読み込み順のルール:
//   - 各 schema-biz-*.ts は、自分より前に並ぶファイル(schema-core / schema-workflow / 他の schema-biz-*)
//     からだけ import する。循環 import を作らないためのルール
//   - そのため、下の export の並び順は依存関係の順(依存先が前)になっている。並び順を変えると
//     import 解決が壊れる可能性がある。新しいファイルは依存先より後ろに並べること
// ==========================================================================

export * from "./schemas/schema-helpers";
export * from "./schemas/schema-core";
export * from "./schemas/schema-workflow";
export * from "./schemas/schema-biz-sales";
export * from "./schemas/schema-biz-purchase-requests";
export * from "./schemas/schema-biz-purchase-orders";
export * from "./schemas/schema-biz-receiving-shipping";
export * from "./schemas/schema-biz-inventory-adjustments";
export * from "./schemas/schema-biz-purchase-recognitions";
export * from "./schemas/schema-biz-billing";
export * from "./schemas/schema-biz-payments";
export * from "./schemas/schema-biz-approval-requests";
export * from "./schemas/schema-biz-accounting-settings";
export * from "./schemas/schema-biz-progress";
export * from "./schemas/schema-biz-analysis";
