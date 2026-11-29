import { env } from "cloudflare:test";

// BUG-122: 帳票ダウンロードの確認コードは DB にハッシュで保存するため、テストでは送ったメールの本文(mail_delivery_logs)から読む。
// 並びはサーバーの選び方(作成時刻の新しい順、同じ時刻なら後から登録した順=最新の送信)に合わせる
export async function latestDownloadOtpCodeFromMail(where: { recipientTo: string } | { documentId: string }): Promise<string> {
  const [column, value] = "recipientTo" in where ? ["recipient_to", where.recipientTo] : ["document_id", where.documentId];
  const row = await env.DB_LOG.prepare(
    `SELECT body FROM mail_delivery_logs WHERE ${column} = ? AND category LIKE '%otp%' ORDER BY performed_at DESC, rowid DESC LIMIT 1`,
  )
    .bind(value)
    .first<{ body: string }>();
  const code = row?.body ? /\n(\d{4,8})\n/.exec(row.body)?.[1] : undefined;
  if (!code) throw new Error("OTP mail not found");
  return code;
}
