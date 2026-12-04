import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { projectsRouter as projectsRouterBase } from "./index";
import {
  projectListResponseSchema,
  registerProjectResponseSchema,
  projectMutationResponseSchema,
} from "shared/master/projects";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階D(テスト時の検査): プロジェクトマスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const projectsRouter = asUserWithScreenPermissions(projectsRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.projects);
  await db.delete(schema.users);
  const now = new Date();
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await projectsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("プロジェクトマスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerProjectResponseSchema に合う", async () => {
    const res = await postJson("/register", { id: "PJ1", name: "案件1", startDate: "2026-01-01" });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerProjectResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列・{data,pagination})の応答は projectListResponseSchema に合う", async () => {
    await postJson("/register", { id: "PJ1", name: "案件1" });
    const arr = await call("/");
    expect(arr.status).toBe(200);
    const arrBody = await arr.json();
    expect(Array.isArray(arrBody)).toBe(true);
    expect(v.safeParse(projectListResponseSchema, arrBody).success).toBe(true);

    const paged = await call("/?page=1&limit=10");
    const pagedBody = await paged.json();
    expect(pagedBody).toHaveProperty("pagination");
    expect(v.safeParse(projectListResponseSchema, pagedBody).success).toBe(true);
  });

  it("PUT /:id と POST /:id/suspend の応答は projectMutationResponseSchema に合う", async () => {
    await postJson("/register", { id: "PJ2", name: "案件2" });
    const put = await call("/PJ2", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "案件2改", status: "active" }),
    });
    expect(put.status).toBe(200);
    expect(v.safeParse(projectMutationResponseSchema, await put.json()).success).toBe(true);

    const suspend = await call("/PJ2/suspend", { method: "POST" });
    expect(suspend.status).toBe(200);
    expect(v.safeParse(projectMutationResponseSchema, await suspend.json()).success).toBe(true);
  });

  it("POST /:id/suspend の後の DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "PJ1", name: "案件1", startDate: "2026-01-01" });
    expect((await call("/PJ1/suspend", { method: "POST" })).status).toBe(200);
    const res = await call("/PJ1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) (1件) の応答は successMessageResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["id,name,memo,startDate,endDate\nPJ-100,一括登録PJ,,,\n"], "projects.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
