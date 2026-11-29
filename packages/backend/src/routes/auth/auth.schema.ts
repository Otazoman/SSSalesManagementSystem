import * as v from "valibot";

// 1. ログインリクエスト用 Schema
// メールアドレス・従業員番号のどちらか一方 + パスワードでログインする(パスワードリセットは引き続きメールアドレス必須)。
export const loginSchema = v.pipe(
  v.object({
    email: v.optional(
      v.pipe(
        v.string("メールアドレスは文字列で指定してください"),
        v.nonEmpty("メールアドレスを入力してください"),
        v.email("有効なメールアドレス形式で入力してください"),
        v.transform((val) => val.trim().toLowerCase()),
      ),
    ),
    employeeNumber: v.optional(
      v.pipe(
        v.string("従業員番号は文字列で指定してください"),
        v.nonEmpty("従業員番号を入力してください"),
        v.transform((val) => val.trim()),
      ),
    ),
    password: v.pipe(
      v.string("パスワードは文字列で指定してください"),
      v.nonEmpty("パスワードを入力してください"),
    ),
  }),
  v.check(
    (input) => Boolean(input.email) !== Boolean(input.employeeNumber),
    "メールアドレスまたは従業員番号のいずれか一方を指定してください",
  ),
);

// 2. 通知設定更新リクエスト用 Schema(プロフィール画面の自己編集用)
export const updateNotificationSettingsSchema = v.object({
  slackUserId: v.optional(v.nullable(v.string())),
  notificationChannel: v.optional(v.picklist(["email", "slack"])),
});

// REQ-004: ログイン時の OTP の確認・再送
export const verifyLoginOtpSchema = v.object({
  challengeId: v.pipe(v.string(), v.nonEmpty("もう一度ログインしてください"), v.maxLength(64)),
  code: v.pipe(
    v.string("確認コードを入力してください"),
    v.transform((val) => val.trim()),
    v.regex(/^\d{4,8}$/, "確認コードは4〜8桁の数字で入力してください"),
  ),
});
// REQ-031: プロフィールでログイン時の OTP を有効にする時の、確認コードの確認(形はログインの確認と同じ)
export const verifyProfileLoginOtpSchema = verifyLoginOtpSchema;
export const resendLoginOtpSchema = v.object({
  challengeId: v.pipe(v.string(), v.nonEmpty("もう一度ログインしてください"), v.maxLength(64)),
});

// 型定義の抽出
export type LoginInput = v.InferOutput<typeof loginSchema>;
export type UpdateNotificationSettingsInput = v.InferOutput<
  typeof updateNotificationSettingsSchema
>;
export type VerifyLoginOtpInput = v.InferOutput<typeof verifyLoginOtpSchema>;
export type ResendLoginOtpInput = v.InferOutput<typeof resendLoginOtpSchema>;
export type VerifyProfileLoginOtpInput = v.InferOutput<typeof verifyProfileLoginOtpSchema>;
