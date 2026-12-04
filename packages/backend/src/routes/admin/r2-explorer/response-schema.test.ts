import { describe, it, expect } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import { r2ExplorerRouter } from "./index";
import {
  r2BucketListResponseSchema,
  r2ObjectListResponseSchema,
  r2UploadResponseSchema,
  r2UsageResponseSchema,
} from "shared/admin/r2-explorer";

// TSK-019 段階D(テスト時の検査): R2エクスプローラーの一覧・アップロードの応答が、shared の定義(valibot)に合うことを確かめる
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await r2ExplorerRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("R2エクスプローラーの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /objects/upload の応答は r2UploadResponseSchema に合い、GET /objects の一覧はフォルダ・ファイルの形が合う", async () => {
    const form = new FormData();
    form.append("bucket", "system");
    form.append("prefix", "response-test/");
    form.append("file", new File([new Uint8Array([1, 2, 3])], "sample.txt", { type: "text/plain" }));
    const uploaded = await call("/objects/upload", { method: "POST", body: form });
    expect(uploaded.status).toBe(200);
    expect(v.safeParse(r2UploadResponseSchema, await uploaded.json()).success).toBe(true);

    const listed = await call("/objects?bucket=system&prefix=response-test/");
    expect(listed.status).toBe(200);
    const body = await listed.json();
    expect(v.safeParse(r2ObjectListResponseSchema, body).success).toBe(true);
    expect((body as { items: unknown[] }).items.length).toBeGreaterThan(0);
  });
});

describe("R2エクスプローラーのバケット一覧・使用容量の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /buckets の応答は r2BucketListResponseSchema に合う", async () => {
    const res = await call("/buckets");
    expect(res.status).toBe(200);
    expect(v.safeParse(r2BucketListResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET /usage の応答は r2UsageResponseSchema に合う(読めないバケットは error を持つ形でも合う)", async () => {
    await env.SYSTEM_BUCKET.put("response-test/usage-sample.txt", "usage");
    const res = await call("/usage");
    expect(res.status).toBe(200);
    expect(v.safeParse(r2UsageResponseSchema, await res.json()).success).toBe(true);
  });
});
