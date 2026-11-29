import { BadRequestError } from "../http/http-error";

// BUG-126: メールに載せるリンクに使う、会社設定のサイトURL(site_url。末尾の / は除く)。
// 未設定のときは送らずに 400 で知らせる(以前は http://localhost:3000 を既定値にして、そのリンクを送っていた)。
// linkLabel は文言に入れるリンクの名前(帳票のダウンロードのリンク・パスワード再設定のリンクなど)
export function requireSiteUrl(
  systemConfig: Record<string, unknown> | null | undefined,
  linkLabel = "ダウンロードのリンク",
): string {
  const siteUrl = String(systemConfig?.site_url ?? "").trim().replace(/\/$/, "");
  if (!siteUrl) {
    throw new BadRequestError(
      `会社設定の「システム本番環境URL (サイトURL)」が未設定のため、${linkLabel}を送れません。会社設定でサイトURLを設定してください`,
    );
  }
  return siteUrl;
}
