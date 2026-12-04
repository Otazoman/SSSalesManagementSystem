import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import { Env } from "../../../types/env";
import { setCookie } from "hono/cookie";
import { refreshSessionCookie } from "../../../platform/auth/get-session";
import { createRequestScope } from "../../../platform/http/request-scope";
import { createDb } from "../../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { CompanySettingsService } from "./company-settings.service";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import {
  UpdateCompanySettingsSchema,
  SendTestEmailSchema,
} from "./company-settings.schema";
import { describeApiRoute, describeMutationRoute } from "../../../platform/openapi/describe-route";
import type { AppContext } from "../../../platform/http/app-context";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { companySettingsClientResponseSchema } from "shared/admin/company-settings";

export const companySettingsRouter = new Hono<{ Bindings: Env }>();

// DIヘルパー関数
function getService(c: AppContext) {
  const scope = createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)));
  return new CompanySettingsService(scope);
}

// 1. システム設定情報の取得 (GET)
companySettingsRouter.get(
  "/",
  describeApiRoute({
    summary: "会社設定情報取得",
    tags: ["company-settings"],
    responseSchema: companySettingsClientResponseSchema,
    responses: {
      200: {
        description:
          "会社設定情報(KVから取得、無ければデフォルト値)。SMTPのパスワード・SlackのBotトークンは空文字で返し、設定済みかどうかを smtp_pass_configured・slack_bot_token_configured で返す",
        schema: companySettingsClientResponseSchema,
      },
    },
  }),
  async (c) => {
  try {
    const service = getService(c);
    const settings = await service.getSettingsForClient();
    return c.json(settings);
  } catch (err) {
    return respondError(c, err, "Cloudflare KVからの設定同期に失敗しました");
  }
});

// 2. システム設定情報の保存・更新 (PUT)
companySettingsRouter.put(
  "/",
  describeMutationRoute({
    summary: "会社設定情報保存・更新",
    tags: ["company-settings"],
    json: UpdateCompanySettingsSchema,
    successDescription: "更新成功",
    successSchema: successMessageResponseSchema,
  }),
  vValidator("json", UpdateCompanySettingsSchema, validationHook()),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const service = getService(c);
      const { response, cookieUpdates } = await service.updateSettings(body);

      // 操作中の管理者自身のセッションcookieに、変更後の会社名・監査ログ有効設定を即時反映する
      // (再ログインなしで以後のリクエストに反映されるようにするため)。未ログイン状態なら何もしない。
      await refreshSessionCookie(c, cookieUpdates.session);

      const maxAgeSeconds = 60 * 60 * 24; // 1日
      setCookie(
        c,
        "login_user_master_approval_enabled",
        cookieUpdates.isPartnerApprovalEnabled ? "true" : "false",
        { maxAge: maxAgeSeconds, path: "/", secure: true, sameSite: "Lax" },
      );
      setCookie(
        c,
        "login_user_quote_approval_enabled",
        cookieUpdates.isQuoteApprovalEnabled ? "true" : "false",
        { maxAge: maxAgeSeconds, path: "/", secure: true, sameSite: "Lax" },
      );

      return c.json(response);
    } catch (err) {
      return respondError(c, err, "Cloudflare KVへの永続化に失敗しました");
    }
  },
);

// 3. テストメール送信機能のエンドポイント (POST)
companySettingsRouter.post(
  "/test-email",
  describeMutationRoute({
    summary: "会社設定テストメール送信",
    tags: ["company-settings"],
    json: SendTestEmailSchema,
    successDescription: "送信成功",
    successSchema: successMessageResponseSchema,
  }),
  vValidator("json", SendTestEmailSchema, validationHook()),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const service = getService(c);
      const result = await service.sendTestEmail(body);
      return c.json(result);
    } catch (err) {
      return respondError(c, err, "テストメールの送信に失敗しました");
    }
  },
);
