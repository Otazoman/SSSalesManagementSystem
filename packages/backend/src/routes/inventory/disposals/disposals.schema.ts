// 廃棄(stock_disposals)の入力チェック・応答の定義は packages/shared/src/inventory/disposals.ts に1か所だけ置く。
// ここは既存の読み込み先(routes・service)を変えないための再公開。
export * from "shared/inventory/disposals";
