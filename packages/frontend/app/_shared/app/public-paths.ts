// ログイン不要で開ける画面のパス(完全一致)。
// proxy.ts(未ログイン時のリダイレクト判定)と app/layout.tsx(認証画面としての表示判定)の両方で使う。
// 変更すると両方に反映されるため、ここだけを編集すること。
// 注意: この中身は Cloudflare Worker(proxy.ts)からも読まれるため、ブラウザ専用・Node専用の import を入れないこと。
// (APIの公開パス /api/... は proxy.ts だけで使うため proxy.ts 側に残している)
const PUBLIC_PAGE_PATHS: ReadonlySet<string> = new Set([
  "/login",
  "/setup-init-admin",
  "/forgot-password",
  "/force-password-change",
  "/password-reset",
  // Item4-c: 見積書OTPダウンロード公開ページ(quoteId/attachmentIdはクエリパラメータで受け取る)
  "/quote-download",
  // Item6 Phase6-4: 出荷指示書/入荷指示書OTPダウンロード公開ページ(外部倉庫向け)
  "/shipment-instruction-download",
  "/receipt-instruction-download",
  // Item7: 注文請書OTPダウンロード公開ページ(取引先向け)
  "/order-download",
  // Item7残課題7: 納品書OTPダウンロード公開ページ(取引先向け)
  "/delivery-note-download",
  // Item9 Phase5: 発注書OTPダウンロード公開ページ(仕入先向け)
  "/purchase-order-download",
  // 検収書発行フォローアップ: 検収書OTPダウンロード公開ページ(仕入先向け)
  "/acceptance-inspection-download",
  // K-4-1: 売上関連書類OTPダウンロード公開ページ(取引先向け)
  "/sales-invoice-download",
  // 追加要望: 請求書OTPダウンロード公開ページ(取引先向け)
  "/billing-download",
]);

export function isPublicPagePath(pathname: string): boolean {
  return PUBLIC_PAGE_PATHS.has(pathname);
}
