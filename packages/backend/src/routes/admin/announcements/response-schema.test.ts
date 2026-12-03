import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import { announcementsRouter } from "./index";
import {
  announcementDeleteResponseSchema,
  announcementListResponseSchema,
  announcementPreviewResponseSchema,
  announcementResponseItemSchema,
} from "shared/admin/announcements";

// TSK-019 段階D(テスト時の検査): お知らせの各 API の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

beforeEach(async () => {
  await env.DB_UI.prepare("DELETE FROM announcements").run();
  await env.COMPANY_SETTINGS.delete("system_announcements");
  await env.COMPANY_SETTINGS.put("system_announcements_migrated_to_d1", "test");
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await announcementsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const base = { title: "お知らせ", body: "<p>本文</p>", publishDate: "2020-01-01", endDate: null, isImportant: false, isPublished: true };

describe("お知らせの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register・PUT /:id・GET /・GET /active・DELETE /:id の応答が合う", async () => {
    const created = await call("/register", json("POST", base));
    expect(created.status).toBe(200);
    const createdBody = await created.json();
    expect(v.safeParse(announcementResponseItemSchema, createdBody).success).toBe(true);
    const id = (createdBody as { id: string }).id;

    const list = await call("/");
    expect(list.status).toBe(200);
    expect(v.safeParse(announcementListResponseSchema, await list.json()).success).toBe(true);

    const active = await call("/active");
    expect(active.status).toBe(200);
    expect(v.safeParse(announcementListResponseSchema, await active.json()).success).toBe(true);

    const updated = await call(`/${id}`, json("PUT", { ...base, title: "更新後" }));
    expect(updated.status).toBe(200);
    expect(v.safeParse(announcementResponseItemSchema, await updated.json()).success).toBe(true);

    const deleted = await call(`/${id}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);
    expect(v.safeParse(announcementDeleteResponseSchema, await deleted.json()).success).toBe(true);
  });

  it("POST /preview の応答は announcementPreviewResponseSchema に合う", async () => {
    const res = await call("/preview", json("POST", { body: "<p>本文</p><script>x</script>" }));
    expect(res.status).toBe(200);
    expect(v.safeParse(announcementPreviewResponseSchema, await res.json()).success).toBe(true);
  });
});
