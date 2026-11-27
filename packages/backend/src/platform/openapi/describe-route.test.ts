import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { Hono } from "hono";
import { generateSpecs } from "hono-openapi";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import type { Env } from "../../types/env";
import { describeApiRoute } from "./describe-route";
import { screenPermissions } from "../auth/screen-permission";
import { seedUserWithScreenPermissions, sessionCookieOf } from "../../../test/support/screen-permission";

// TSK-008: describeApiRoute の permission(1つの宣言で、権限の確認とドキュメントの両方を作る)
const db = drizzle(env.DB, { schema });
const permission = screenPermissions("sales_orders");

function buildApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.post(
    "/guarded",
    describeApiRoute({ summary: "権限つき", tags: ["test"], responses: { 200: { description: "成功" } }, permission: permission.create }),
    (c) => c.json({ success: true }),
  );
  app.post(
    "/custom-message",
    describeApiRoute({
      summary: "文言つき",
      tags: ["test"],
      responses: { 200: { description: "成功" } },
      permission: { ...permission.delete, message: "受注を削除する権限がありません" },
    }),
    (c) => c.json({ success: true }),
  );
  app.post(
    "/any-of",
    describeApiRoute({
      summary: "どれか1つ",
      tags: ["test"],
      responses: { 200: { description: "成功" } },
      permission: [permission.create, screenPermissions("sales_quotes").create],
    }),
    (c) => c.json({ success: true }),
  );
  app.post("/open", describeApiRoute({ summary: "権限なし", tags: ["test"], responses: { 200: { description: "成功" } } }), (c) =>
    c.json({ success: true }),
  );
  return app;
}
const post = async (app: Hono<{ Bindings: Env }>, path: string, cookie?: string) =>
  app.request(path, { method: "POST", headers: cookie ? { Cookie: cookie } : {} }, env);

beforeEach(async () => {
  await db.delete(schema.userRoles);
  await db.delete(schema.rolePermissions);
  await db.delete(schema.permissions);
  await db.delete(schema.roles);
  await db.delete(schema.users);
});

describe("describeApiRoute の permission(TSK-008)", () => {
  it("ログインしていなければ 401、権限が無ければ 403、権限があれば実行する", async () => {
    const app = buildApp();
    expect((await post(app, "/guarded")).status).toBe(401);

    const viewer = await seedUserWithScreenPermissions("u-viewer", ["sales_orders:read", "sales_orders:update"]);
    const denied = await post(app, "/guarded", viewer);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ success: false, message: "この操作をする権限がありません" });

    const creator = await seedUserWithScreenPermissions("u-creator", ["sales_orders:create"]);
    expect((await post(app, "/guarded", creator)).status).toBe(200);
  });

  it("システム管理者(admin ロール)は全て実行できる。複数のロールの権限は合わせて判断する", async () => {
    const app = buildApp();
    const admin = await seedUserWithScreenPermissions("u-admin", [], "admin");
    expect((await post(app, "/guarded", admin)).status).toBe(200);

    await seedUserWithScreenPermissions("u-multi", ["sales_quotes:create"], "role-a");
    const multi = await seedUserWithScreenPermissions("u-multi", ["sales_orders:create"], "role-b");
    expect((await post(app, "/guarded", multi)).status).toBe(200);
  });

  it("権限が無い時の文言を変えられる。permission を指定しない API は今までどおり確かめない", async () => {
    const app = buildApp();
    const none = await seedUserWithScreenPermissions("u-none", []);
    const denied = await post(app, "/custom-message", none);
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as { message: string }).message).toBe("受注を削除する権限がありません");
    expect((await post(app, "/open")).status).toBe(200);
    expect((await post(app, "/open", await sessionCookieOf("u-none"))).status).toBe(200);
  });

  it("ドキュメントに、必要な権限と 401・403 の応答が載る(権限の無い API には載らない)", async () => {
    const specs = (await generateSpecs(buildApp())) as {
      paths: Record<string, { post: { description?: string; responses: Record<string, { description: string }> } }>;
    };
    const guarded = specs.paths["/guarded"].post;
    expect(guarded.description).toBe("必要な画面の権限: 受注管理の登録(sales_orders:create)");
    expect(guarded.responses["401"].description).toBe("未ログイン");
    expect(guarded.responses["403"].description).toBe("権限が無い(必要な画面の権限: 受注管理の登録(sales_orders:create))");
    expect(guarded.responses["200"].description).toBe("成功");
    const open = specs.paths["/open"].post;
    expect(open.description).toBeUndefined();
    expect(open.responses["403"]).toBeUndefined();
  });

  it("配列を渡すと、どれか1つの権限があれば実行する。ドキュメントには候補の全部が載る", async () => {
    const app = buildApp();
    expect((await post(app, "/any-of", await seedUserWithScreenPermissions("any-of-none", ["sales_orders:read"]))).status).toBe(403);
    expect((await post(app, "/any-of", await seedUserWithScreenPermissions("any-of-orders", ["sales_orders:create"]))).status).toBe(200);
    expect((await post(app, "/any-of", await seedUserWithScreenPermissions("any-of-quotes", ["sales_quotes:create"]))).status).toBe(200);

    const specs = (await generateSpecs(app)) as { paths: Record<string, { post: { description?: string } }> };
    expect(specs.paths["/any-of"].post.description).toBe(
      "必要な画面の権限(どれか1つ): 受注管理の登録(sales_orders:create)・見積管理の登録(sales_quotes:create)",
    );
  });
});
