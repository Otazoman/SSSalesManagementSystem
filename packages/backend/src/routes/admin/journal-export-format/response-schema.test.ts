import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import { journalExportFormatRouter as journalExportFormatRouterBase } from "./index";
import { asUserWithScreenPermissions, ACCOUNTING_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { journalExportFormatResponseSchema } from "shared/admin/journal-export-format";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): 仕訳CSV出力フォーマットの応答が、shared の定義(valibot)に合うことを確かめる
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
// TSK-008: 書き込みの API は画面の権限を確かめるため、会計の画面の権限を持つユーザーとして呼ぶ
const journalExportFormatRouter = asUserWithScreenPermissions(journalExportFormatRouterBase, ACCOUNTING_SCREEN_RESOURCES);

beforeEach(async () => {
  await env.COMPANY_SETTINGS.delete("journal_export_format");
});

async function call(method: string, path: string, body?: unknown) {
  const ctx = createExecutionContext();
  const res = await journalExportFormatRouter.request(
    path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("仕訳CSV出力フォーマットの応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (未設定時の既定値)の応答が合う", async () => {
    const res = await call("GET", "/");
    expect(res.status).toBe(200);
    expect(v.safeParse(journalExportFormatResponseSchema, await res.json()).success).toBe(true);
  });

  it("PUT / の応答は successMessageResponseSchema に合い、保存後の GET も合う", async () => {
    const current = await (await call("GET", "/")).json();
    const put = await call("PUT", "/", current);
    expect(put.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await put.json()).success).toBe(true);

    const after = await call("GET", "/");
    expect(v.safeParse(journalExportFormatResponseSchema, await after.json()).success).toBe(true);
  });
});
