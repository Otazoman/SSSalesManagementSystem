import { describe, it, expect } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import { r2ExplorerRouter } from "./index";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): R2 エクスプローラーの書き込み系(削除・名前変更)の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

async function callPost(path: string, body: unknown) {
  const ctx = createExecutionContext();
  const res = await r2ExplorerRouter.request(
    path,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("R2 エクスプローラーの書き込み系の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("POST /objects/delete の応答は successMessageResponseSchema に合う", async () => {
    await env.SYSTEM_BUCKET.put("r2-explorer-test/schema/delete.txt", "to-delete");
    const res = await callPost("/objects/delete", { bucket: "system", key: "r2-explorer-test/schema/delete.txt" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /objects/rename の応答は successMessageResponseSchema に合う", async () => {
    await env.SYSTEM_BUCKET.put("r2-explorer-test/schema/old.txt", "rename-content");
    const res = await callPost("/objects/rename", {
      bucket: "system",
      oldKey: "r2-explorer-test/schema/old.txt",
      newKey: "r2-explorer-test/schema/new.txt",
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
