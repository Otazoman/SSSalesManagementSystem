/**
 * 監査ログに書く値(oldValues / newValues)から、秘密情報を書く前に取り除く(多層防御)。
 * 各呼び出し元で個別に伏せ字にしている分の取りこぼしを、書き込みの場所(writer)で止めるためのもの。
 *
 * - オブジェクト・配列を再帰的にたどり、下のパターンに一致するキーの値を "[REDACTED]" に置き換える
 * - キーは大文字小文字を区別せず、アンダースコアを除いて全体一致で比べる(smtp_pass / smtpPass 等の両方に一致)
 * - 既に "[REDACTED" で始まる文字列(呼び出し元が付けた伏せ字)はそのまま残す
 * - 入力は書き換えない(新しいオブジェクトを返す)
 * - 一致しないキー(key / id / email / ip / 口座情報など)は変更しない
 * - 監査ログの書き込みに渡される値は全てオブジェクト・配列(JSON文字列は渡されない)のため、文字列は解析せずそのまま返す
 */
const REDACTED = "[REDACTED]";

/** 正規化後のキー(小文字・アンダースコアを除去)で比べる秘密情報のキー一覧 */
const SECRET_KEYS: ReadonlySet<string> = new Set(
  [
    "password",
    "passwordHash",
    "smtp_pass",
    "smtpPass",
    "slack_bot_token",
    "token",
    "accessToken",
    "refreshToken",
    "resetToken",
    "secret",
    "clientSecret",
    "apiKey",
    "api_key",
    "sessionId",
    "session_id",
    "codeHash",
    "code_hash",
    "otpCode",
    "otp_code",
    "credential",
    "credentials",
    "salt",
    "cookie",
  ].map(normalizeKey),
);

function normalizeKey(key: string): string {
  return key.replace(/_/g, "").toLowerCase();
}

function isSecretKey(key: string): boolean {
  return SECRET_KEYS.has(normalizeKey(key));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function maskValue(value: unknown): unknown {
  if (typeof value === "string" && value.startsWith("[REDACTED")) return value;
  return REDACTED;
}

export function redactAuditValues(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactAuditValues(item));
  }
  if (isPlainObject(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = isSecretKey(key) ? maskValue(item) : redactAuditValues(item);
    }
    return result;
  }
  return value;
}
