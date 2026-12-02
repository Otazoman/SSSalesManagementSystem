import { requireSiteUrl } from "../notifications/require-site-url";

// メール本文へ、取引先向けダウンロード画面のリンクを差し込む。
// テンプレートに{download_link}が記載されていればそこへ置換し、無ければ本文末尾に案内文付きで追記する
// (既存テンプレートを編集しなくても必ずリンクが届くようにするためのフォールバック)。
// サイトURL(会社設定 site_url)が未設定の時は requireSiteUrl が 400 を投げる(BUG-126)。
export type DownloadLinkTarget = {
  // サイトURLに続ける画面のパス(例: "/quote-download")
  path: string;
  // リンクの query。並べた順に「key=値(encodeURIComponent)」で繋ぐ
  query: ReadonlyArray<readonly [key: string, value: string]>;
  // 案内文に入る書類名(例: "見積書" → 「見積書のダウンロードはこちらのリンクからお願いいたします。」)
  documentLabel: string;
};

export function appendOrInjectDownloadLink(
  body: string,
  systemConfig: Record<string, unknown>,
  target: DownloadLinkTarget,
): string {
  const siteUrl = requireSiteUrl(systemConfig);
  const query = target.query
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  const downloadLink = `${siteUrl}${target.path}?${query}`;

  if (body.includes("{download_link}")) {
    return body.replace(/{download_link}/g, downloadLink);
  }

  return [
    body,
    "",
    "--------------------------------------------------",
    `${target.documentLabel}のダウンロードはこちらのリンクからお願いいたします。`,
    downloadLink,
    "(リンクを開いた後、ご登録のメールアドレス宛に送信される確認コードの入力が必要です)",
    "--------------------------------------------------",
  ].join("\n");
}
