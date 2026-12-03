// 品質区分変更(stock_reclassifications)の入力チェック・応答の定義は packages/shared/src/inventory/reclassifications.ts に1か所だけ置く。
// ここは既存の読み込み先(routes・service)を変えないための再公開。
export * from "shared/inventory/reclassifications";
