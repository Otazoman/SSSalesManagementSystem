/**
 * 最終状態(SUCCESS / 再送しない FAILED)になった通知の本文から、秘密の値を消す。
 * mail_delivery_logs(DB_LOG)は期間の制限なく残るため、パスワード再設定のURLの token と、
 * 帳票ダウンロードの確認コードを、送信後に本文から取り除く。
 *
 * - 送信には使わない(送るのは登録された全文)。再送の判断にも使わない。
 * - category 単位で定義する。ここに無い category の本文は一切変えない。
 * - 帳票の確認コードのメールは、本文の並び(見出し・空行・コードの行)を決めて、ここで読む。
 */

export const REDACTED_RESET_TOKEN = "(保存しません)";
export const REDACTED_OTP_CODE = "(確認コードは保存しません)";

const DOCUMENT_OTP_HEADER_SUFFIX = "ダウンロードの確認コードは以下の通りです。";
const DOCUMENT_OTP_CODE_LINE_INDEX = 2;

/**
 * 帳票ダウンロードの確認コードのメール本文を組み立てる(document-otp.ts が使う)。
 * 並び: 0=見出し / 1=空行 / 2=確認コード / 3=空行 / 4=有効期限 / 5=注意書き
 */
export function buildDocumentOtpMailBody(params: {
  label: string;
  otpCode: string;
  expiryMinutes: number;
}): string {
  return [
    `${params.label}${DOCUMENT_OTP_HEADER_SUFFIX}`,
    "",
    params.otpCode,
    "",
    `このコードは発行から${params.expiryMinutes}分間有効です。`,
    "心当たりのない場合は、このメールを破棄してください。",
  ].join("\n");
}

// パスワード再設定の本文: `${siteUrl}/password-reset?token=${token}`(token は UUID。空白・改行の前まで)
const RESET_TOKEN_PATTERN = /password-reset\?token=\S+/g;

function redactPasswordResetBody(body: string): string {
  return body.replace(RESET_TOKEN_PATTERN, `password-reset?token=${REDACTED_RESET_TOKEN}`);
}

// 確認コードの本文の並びが想定と違う時は、中身が分からないので本文全体を消す(漏らさない側に倒す)
function redactDocumentOtpBody(body: string): string {
  const lines = body.split("\n");
  const layoutMatches =
    lines.length > DOCUMENT_OTP_CODE_LINE_INDEX &&
    lines[0].endsWith(DOCUMENT_OTP_HEADER_SUFFIX) &&
    lines[1] === "" &&
    /^\d+$/.test(lines[DOCUMENT_OTP_CODE_LINE_INDEX]);
  if (!layoutMatches) return REDACTED_OTP_CODE;
  lines[DOCUMENT_OTP_CODE_LINE_INDEX] = REDACTED_OTP_CODE;
  return lines.join("\n");
}

// 帳票の確認コードのメールの category。document-otp.ts の呼び出し元 6 件と、
// 入荷指示書・出荷指示書・納品書が直接登録する 3 件(本文の並びは同じ)
const DOCUMENT_OTP_CATEGORIES = [
  "quote_download_otp",
  "purchase_order_download_otp",
  "sales_order_download_otp",
  "sales_invoice_download_otp",
  "billing_download_otp",
  "acceptance_inspection_download_otp",
  "receipt_instruction_download_otp",
  "shipment_instruction_download_otp",
  "delivery_note_download_otp",
];

const BODY_REDACTORS = new Map<string, (body: string) => string>([
  ["password_reset", redactPasswordResetBody],
  ...DOCUMENT_OTP_CATEGORIES.map((category): [string, (body: string) => string] => [category, redactDocumentOtpBody]),
]);

/** 最終状態の行の本文を、消した後の本文にする。対象外の category は入力をそのまま返す */
export function redactSentBody(category: string, body: string | null): string | null {
  if (body === null) return null;
  const redact = BODY_REDACTORS.get(category);
  return redact ? redact(body) : body;
}
