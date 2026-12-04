// 棚卸(stock_audits)の入力チェック・応答の定義は packages/shared/src/inventory/audits.ts に1か所だけ置く。
// ここは既存の読み込み先(routes・service)を変えないための再公開。
export * from "shared/inventory/audits";
