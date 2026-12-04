// 倉庫間移動(stock_transfers / stock_transfer_items)の入力チェック・応答の定義は packages/shared/src/inventory/transfers.ts に1か所だけ置く。
// ここは既存の読み込み先(routes・service)を変えないための再公開。
export * from "shared/inventory/transfers";
