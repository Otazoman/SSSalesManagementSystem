import { describe, it, expect } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import { mailSettingsRouter } from "./index";
import {
  mailR2ExplorerResponseSchema,
  mailTemplateListResponseSchema,
  mailReportTemplateDeleteResponseSchema,
  mailTemplateUpdateResponseSchema,
  mailUploadFileResponseSchema,
} from "shared/admin/mail-settings";

// TSK-019 段階D(テスト時の検査): 帳票メール設定の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// 送信テスト(POST /test-email)の成功は実SMTPが要るため対象外(失敗時は 500 で検査の対象外)。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await mailSettingsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

describe("帳票メール設定の応答が shared の定義に合う(検査フラグ on)", () => {
  it("PUT / の応答は mailTemplateUpdateResponseSchema に合う", async () => {
    await call("/"); // 未設定なら初期登録
    const res = await call("/", json("PUT", { id: "sales_quote", subjectTemplate: "件名", bodyTemplate: "本文" }));
    expect(res.status).toBe(200);
    expect(v.safeParse(mailTemplateUpdateResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /upload-file・DELETE /report-template/:id の応答が合う", async () => {
    const form = new FormData();
    form.append("fileType", "report_template");
    form.append("documentTypeId", "sales_quote");
    form.append("file", new File([new Uint8Array([1, 2, 3])], "template.xlsx"));
    const uploaded = await call("/upload-file", { method: "POST", body: form });
    expect(uploaded.status).toBe(200);
    expect(v.safeParse(mailUploadFileResponseSchema, await uploaded.json()).success).toBe(true);

    const deleted = await call("/report-template/sales_quote", { method: "DELETE" });
    expect(deleted.status).toBe(200);
    expect(v.safeParse(mailReportTemplateDeleteResponseSchema, await deleted.json()).success).toBe(true);
  });
});

describe("帳票メール設定の一覧・R2一覧の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / は配列(page/limit 未指定)と {data, pagination}(指定時)のどちらも合う", async () => {
    const list = await call("/");
    expect(list.status).toBe(200);
    expect(v.safeParse(mailTemplateListResponseSchema, await list.json()).success).toBe(true);

    const paged = await call("/?page=1&limit=5");
    expect(paged.status).toBe(200);
    const body = await paged.json();
    expect(v.safeParse(mailTemplateListResponseSchema, body).success).toBe(true);
    expect(body).toHaveProperty("pagination");
  });

  it("GET /r2-explorer の応答は mailR2ExplorerResponseSchema に合う(フォルダ・ファイルを含む)", async () => {
    await env.SYSTEM_BUCKET.put("response-test/mail-sample.txt", "sample");
    const res = await call("/r2-explorer?bucket=system&prefix=response-test/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(mailR2ExplorerResponseSchema, body).success).toBe(true);
    expect((body as { items: unknown[] }).items.length).toBeGreaterThan(0);
  });
});
