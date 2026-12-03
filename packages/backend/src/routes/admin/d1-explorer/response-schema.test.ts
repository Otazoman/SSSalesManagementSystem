import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import { d1ExplorerRouter } from "./index";
import { d1RowWriteResponseSchema } from "shared/admin/d1-explorer";

// TSK-019 段階D(テスト時の検査): D1編集(更新・削除)の応答が、shared の定義(valibot)に合うことを確かめる
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
const db = drizzle(env.DB, { schema });
const now = new Date();

beforeEach(async () => {
  await db.delete(schema.userRoles);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
});

async function post(path: string, body: unknown) {
  const ctx = createExecutionContext();
  const res = await d1ExplorerRouter.request(
    path,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("D1編集の応答が d1RowWriteResponseSchema に合う(検査フラグ on)", () => {
  it("POST /rows/update の応答が合う", async () => {
    const res = await post("/rows/update", {
      db: "main",
      table: "users",
      key: { id: "user-001" },
      values: { name: "更新後" },
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(d1RowWriteResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /rows/delete の応答が合う", async () => {
    const res = await post("/rows/delete", {
      db: "main",
      table: "users",
      key: { id: "user-001" },
      confirmTable: "users",
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(d1RowWriteResponseSchema, await res.json()).success).toBe(true);
  });
});
