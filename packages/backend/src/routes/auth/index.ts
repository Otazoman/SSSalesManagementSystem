import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import { Env } from "../../types/env";
import { AuthRepository } from "./auth.repository";
import { AuthService } from "./auth.service";
import { respondError, validationHook } from "../../platform/http/error-handler";
import {
  loginSchema,
  resendLoginOtpSchema,
  updateNotificationSettingsSchema,
  verifyLoginOtpSchema,
  verifyProfileLoginOtpSchema,
} from "./auth.schema";
import { clearSessionCookie, getSession } from "../../platform/auth/get-session";
import { describeApiRoute, successMessageSchema } from "../../platform/openapi/describe-route";
import { authProfileResponseSchema } from "shared/auth/profile";
import type { AppContext } from "../../platform/http/app-context";
import { createRequestScope } from "../../platform/http/request-scope";
import { createDb } from "../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../platform/repository/fallback-operator";

const authRouter = new Hono<{ Bindings: Env }>();

// DIヘルパー関数
function getService(c: AppContext) {
  const repo = new AuthRepository(c.env.DB);
  const scope = createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)));
  return new AuthService(repo, c.env, scope);
}

// 1. ログイン
authRouter.post(
  "/login",
  describeApiRoute({
    summary: "ログイン(メールアドレスまたは従業員番号とパスワード)",
    tags: ["auth"],
    json: loginSchema,
    responses: {
      200: {
        description:
          "ログイン成功(セッションの cookie を発行し、ユーザーの情報を返す)。ログイン時の確認コード(OTP)が必要な時は、cookie は発行せず otpRequired・challengeId などを返す",
      },
      400: { description: "入力が不正" },
      401: { description: "メールアドレス(または従業員番号)またはパスワードが正しくない" },
      403: { description: "アカウントが無効、またはログインの失敗が続いてロック中" },
      503: { description: "確認コード(OTP)を送れなかった" },
    },
  }),
  vValidator("json", loginSchema, validationHook()),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const service = getService(c);

      const result = await service.login(c, body);
      return c.json(result.data, result.status as any);
    } catch (err) {
      return respondError(c, err, "サーバー内部でエラーが発生しました");
    }
  },
);

// REQ-004: ログイン時の OTP の確認(合っていればセッションを発行する)・再送。ログイン前に使う
authRouter.post(
  "/login/otp/verify",
  describeApiRoute({
    summary: "ログイン時の確認コード(OTP)の確認(ログイン前)",
    tags: ["auth"],
    json: verifyLoginOtpSchema,
    responses: {
      200: { description: "確認コードが正しい(セッションの cookie を発行し、ユーザーの情報を返す)" },
      400: { description: "入力が不正、または確認コードの期限切れ・入力の回数の上限(restart: true の時はログインからやり直す)" },
      401: { description: "確認コードが正しくない(残りの入力の回数を返す)" },
      403: { description: "ログインの失敗が続いてロックされた" },
    },
  }),
  vValidator("json", verifyLoginOtpSchema, validationHook()),
  async (c) => {
    try {
      const result = await getService(c).verifyLoginOtp(c, c.req.valid("json"));
      return c.json(result.data, result.status as any);
    } catch (err) {
      return respondError(c, err, "サーバー内部でエラーが発生しました");
    }
  },
);

authRouter.post(
  "/login/otp/resend",
  describeApiRoute({
    summary: "ログイン時の確認コード(OTP)の再送(ログイン前)",
    tags: ["auth"],
    json: resendLoginOtpSchema,
    responses: {
      200: { description: "確認コードを送り直した" },
      400: { description: "入力が不正、または確認コードの期限切れ(restart: true の時はログインからやり直す)" },
      403: { description: "ログインの失敗が続いてロック中" },
      429: { description: "再送の間隔より早い(retryAfterSeconds を返す)" },
      503: { description: "確認コードを送れなかった" },
    },
  }),
  vValidator("json", resendLoginOtpSchema, validationHook()),
  async (c) => {
    try {
      const result = await getService(c).resendLoginOtp(c.req.valid("json"));
      return c.json(result.data, result.status as any);
    } catch (err) {
      return respondError(c, err, "サーバー内部でエラーが発生しました");
    }
  },
);

// 2. プロフィール取得
authRouter.get(
  "/profile",
  describeApiRoute({
    summary: "ログイン中のユーザーのプロフィール(画面の権限・所属部門・承認機能のスイッチ・通知設定)",
    tags: ["auth"],
    responseSchema: authProfileResponseSchema,
    responses: {
      200: { description: "プロフィール(permissions は付与された全ロールの画面の権限を合わせたもの)", schema: authProfileResponseSchema },
      401: { description: "未ログイン" },
    },
  }),
  async (c) => {
  try {
    const session = await getSession(c);

    const service = getService(c);

    const result = await service.getProfile(session);
    return c.json(result.data, result.status as any);
  } catch (err) {
    return respondError(c, err, "プロフィールの取得に失敗しました");
  }
});

// 3. 通知設定の自己編集(プロフィール画面: SlackメンバーID・通知方法)
authRouter.put(
  "/profile/notification-settings",
  describeApiRoute({
    summary: "本人の通知設定の更新(Slack のメンバーID・通知方法)",
    tags: ["auth"],
    json: updateNotificationSettingsSchema,
    responses: {
      200: { description: "更新した", schema: successMessageSchema },
      400: { description: "入力が不正" },
      401: { description: "未ログイン" },
    },
  }),
  vValidator("json", updateNotificationSettingsSchema, validationHook()),
  async (c) => {
    try {
      const session = await getSession(c);
      const body = c.req.valid("json");
      const service = getService(c);

      const result = await service.updateNotificationSettings(
        session,
        body,
      );
      return c.json(result.data, result.status as any);
    } catch (err) {
      return respondError(c, err, "通知設定の更新に失敗しました");
    }
  },
);

// REQ-031: プロフィールで本人がログイン時の OTP を有効にする(確認コードを送る → 確認コードが合えば有効にする)
authRouter.post(
  "/profile/login-otp/start",
  describeApiRoute({
    summary: "本人のログイン時の確認コード(OTP)を有効にする(1): 確認コードを送る",
    tags: ["auth"],
    responses: {
      200: { description: "確認コードを送った(challengeId などを返す)" },
      400: { description: "すでに有効、またはメールで送れる設定が無い" },
      401: { description: "未ログイン" },
      429: { description: "再送の間隔より早い(retryAfterSeconds を返す)" },
      503: { description: "確認コードを送れなかった" },
    },
  }),
  async (c) => {
  try {
    const result = await getService(c).startProfileLoginOtp(await getSession(c));
    return c.json(result.data, result.status as any);
  } catch (err) {
    return respondError(c, err, "確認コードの送信に失敗しました");
  }
});

authRouter.post(
  "/profile/login-otp/verify",
  describeApiRoute({
    summary: "本人のログイン時の確認コード(OTP)を有効にする(2): 確認コードを確かめて有効にする",
    tags: ["auth"],
    json: verifyProfileLoginOtpSchema,
    responses: {
      200: { description: "有効にした", schema: successMessageSchema },
      400: { description: "入力が不正、または確認コードの期限切れ・入力の回数の上限(restart: true の時は最初からやり直す)" },
      401: { description: "未ログイン、または確認コードが正しくない(残りの入力の回数を返す)" },
    },
  }),
  vValidator("json", verifyProfileLoginOtpSchema, validationHook()),
  async (c) => {
    try {
      const result = await getService(c).verifyProfileLoginOtp(await getSession(c), c.req.valid("json"));
      return c.json(result.data, result.status as any);
    } catch (err) {
      return respondError(c, err, "確認コードの確認に失敗しました");
    }
  },
);

// 4. ログアウト
authRouter.post(
  "/logout",
  describeApiRoute({
    summary: "ログアウト(このユーザーのそれまでのログインを全て無効にし、cookie を消す)",
    tags: ["auth"],
    responses: { 200: { description: "ログアウトした" } },
  }),
  async (c) => {
  try {
    const session = await getSession(c);
    const service = getService(c);
    const result = await service.logout(session);
    // cookie の削除は応答の組み立て(ここ)で行う(従来どおり、セッションの失効の後)
    clearSessionCookie(c);
    return c.json(result.data, result.status as any);
  } catch (err) {
    return respondError(c, err, "ログアウト処理に失敗しました");
  }
});

export { authRouter };
