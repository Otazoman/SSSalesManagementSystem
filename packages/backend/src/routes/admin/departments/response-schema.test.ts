import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { departmentsRouter } from "./index";
import {
  departmentListResponseSchema,
  departmentMutationResponseSchema,
  departmentRecordSchema,
} from "shared/master/departments";
import * as v from "valibot";
import { successMessageResponseSchema } from "shared/validation/success-message";

// TSK-019 段階C(テスト時の検査): 部署マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.userRoles);
  await db.delete(schema.departments);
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
  const res = await departmentsRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

describe("部署マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は departmentMutationResponseSchema に合う", async () => {
    const res = await call("/register", jsonInit("POST", { id: "DEPT-R-1", name: "部署R" }));
    expect(res.status).toBe(200);
    expect(v.safeParse(departmentMutationResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は departmentListResponseSchema に合い、親部署つきの1件は departmentRecordSchema に合う", async () => {
    await call("/register", jsonInit("POST", { id: "DEPT-P", name: "親" }));
    await call("/register", jsonInit("POST", { id: "DEPT-C", name: "子", parentDepartmentId: "DEPT-P" }));

    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(departmentListResponseSchema, body).success).toBe(true);

    const child = (body as Array<{ id: string; parentDepartmentId: string | null }>).find((d) => d.id === "DEPT-C");
    expect(child?.parentDepartmentId).toBe("DEPT-P");
    expect(v.safeParse(departmentRecordSchema, child).success).toBe(true);
  });

  it("GET /?page&limit の応答({data,pagination})は departmentListResponseSchema に合う", async () => {
    await call("/register", jsonInit("POST", { id: "DEPT-Q", name: "部署Q" }));
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(departmentListResponseSchema, body).success).toBe(true);
  });

  it("PUT /:id の応答は departmentMutationResponseSchema に合う", async () => {
    await call("/register", jsonInit("POST", { id: "DEPT-U", name: "部署U" }));
    const res = await call("/DEPT-U", jsonInit("PUT", { name: "部署U改" }));
    expect(res.status).toBe(200);
    expect(v.safeParse(departmentMutationResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend と /:id/restore の応答は departmentMutationResponseSchema に合う", async () => {
    await call("/register", jsonInit("POST", { id: "DEPT-S", name: "部署S" }));

    const suspended = await call("/DEPT-S/suspend", { method: "POST" });
    expect(suspended.status).toBe(200);
    expect(v.safeParse(departmentMutationResponseSchema, await suspended.json()).success).toBe(true);

    const restored = await call("/DEPT-S/restore", { method: "POST" });
    expect(restored.status).toBe(200);
    expect(v.safeParse(departmentMutationResponseSchema, await restored.json()).success).toBe(true);
  });
});

describe("部署マスタのCSV取込の応答が successMessageResponseSchema に合う(検査フラグ on)", () => {
  it("POST /bulk-register の応答は successMessageResponseSchema に合う", async () => {
    const csv = [
      "id,name,parentDepartmentId,memo,validFrom,validTo",
      "DEPT-CSV,CSV部署,,,,",
    ].join("\n");
    const form = new FormData();
    form.set("file", new File([csv], "departments.csv", { type: "text/csv" }));
    const ctx = createExecutionContext();
    const res = await departmentsRouter.request("/bulk-register", { method: "POST", body: form }, validatingEnv, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});
