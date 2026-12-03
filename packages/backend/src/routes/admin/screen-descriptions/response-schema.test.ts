import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import { screenDescriptionsRouter } from "./index";
import {
  screenDescriptionDeleteResponseSchema,
  screenDescriptionListResponseSchema,
  screenDescriptionPreviewResponseSchema,
  screenDescriptionResponseItemSchema,
} from "shared/admin/screen-descriptions";

// TSK-019 段階D(テスト時の検査): 画面の説明の各 API の応答が、shared の定義(valibot)に合うことを確かめる
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

beforeEach(async () => {
  await env.DB_UI.prepare("DELETE FROM screen_descriptions").run();
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await screenDescriptionsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

describe("画面の説明の応答が shared の定義に合う(検査フラグ on)", () => {
  it("PUT / ・GET / ・DELETE / の応答が合う", async () => {
    const put = await call("/", json("PUT", { path: "/sales/quotes", descriptionHtml: "<p>説明</p>" }));
    expect(put.status).toBe(200);
    expect(v.safeParse(screenDescriptionResponseItemSchema, await put.json()).success).toBe(true);

    const list = await call("/");
    expect(list.status).toBe(200);
    expect(v.safeParse(screenDescriptionListResponseSchema, await list.json()).success).toBe(true);

    const del = await call("/?path=" + encodeURIComponent("/sales/quotes"), { method: "DELETE" });
    expect(del.status).toBe(200);
    expect(v.safeParse(screenDescriptionDeleteResponseSchema, await del.json()).success).toBe(true);
  });

  it("POST /preview の応答は screenDescriptionPreviewResponseSchema に合う", async () => {
    const res = await call("/preview", json("POST", { body: "<p>本文</p>" }));
    expect(res.status).toBe(200);
    expect(v.safeParse(screenDescriptionPreviewResponseSchema, await res.json()).success).toBe(true);
  });
});
