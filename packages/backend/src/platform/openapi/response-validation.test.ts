import { describe, it, expect, vi, afterEach } from "vitest";
import { env } from "cloudflare:test";
import { Hono } from "hono";
import * as v from "valibot";
import type { Env } from "../../types/env";
import { describeApiRoute } from "./describe-route";

// TSK-019 段階C: 応答の検査(ENABLE_RESPONSE_VALIDATION)。開発・テスト専用
const responseSchema = v.object({ name: v.string(), count: v.number() });
const validBody = { name: "箱", count: 3 };
const invalidBody = { name: "箱", count: "3" };

function buildApp(body: unknown, status = 200) {
  const app = new Hono<{ Bindings: Env }>();
  app.get(
    "/item",
    describeApiRoute({
      summary: "検査つき",
      tags: ["test"],
      responses: { 200: { description: "成功", schema: responseSchema } },
      responseSchema,
    }),
    (c) => c.json(body, status as 200),
  );
  return app;
}

const get = (app: Hono<{ Bindings: Env }>, flag: string | undefined) =>
  app.request("/item", {}, flag === undefined ? env : { ...env, ENABLE_RESPONSE_VALIDATION: flag });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ENABLE_RESPONSE_VALIDATION による応答の検査", () => {
  it("フラグが \"true\" で、応答が仕様に合えば、応答をそのまま返す", async () => {
    const res = await get(buildApp(validBody), "true");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(validBody);
  });

  it("フラグが \"true\" で、応答が仕様に合わなければ 500 を返し、問題の内容を応答と console.error に出す", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await get(buildApp(invalidBody), "true");
    expect(res.status).toBe(500);
    const body = (await res.json()) as { success: boolean; message: string; issues: { path: string; message: string }[] };
    expect(body.success).toBe(false);
    expect(body.message).toContain("仕様と一致しません");
    expect(body.issues).toHaveLength(1);
    expect(body.issues[0].path).toBe("count");
    expect(errorSpy).toHaveBeenCalled();
  });

  it("フラグが \"true\" 以外(未設定を含む)なら、仕様に合わない応答でも手を加えず、検査もしない", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const cloneSpy = vi.spyOn(Response.prototype, "clone");
    for (const flag of [undefined, "false", "1"]) {
      const res = await get(buildApp(invalidBody), flag);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(invalidBody);
    }
    expect(errorSpy).not.toHaveBeenCalled();
    expect(cloneSpy).not.toHaveBeenCalled();
  });

  it("フラグが \"true\" でも、成功(2xx)以外の応答は検査しない(エラー応答はそのまま返す)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await get(buildApp({ success: false, message: "不正な入力です" }, 400), "true");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, message: "不正な入力です" });
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
