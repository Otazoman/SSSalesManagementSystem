import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { warehousesRouter as warehousesRouterBase } from "./index";
import {
  warehouseListResponseSchema,
  registerWarehouseResponseSchema,
} from "shared/master/warehouses";
import * as v from "valibot";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import { successMessageResponseSchema } from "shared/validation/success-message";
import { attachmentUploadResponseSchema } from "shared/master/warehouses";

// TSK-019 段階D(テスト時の検査): 倉庫マスタの実際の応答が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
// あわせて、status の入力・CSV 取込で3つ以外の値を断ることを確かめる。
const warehousesRouter = asUserWithScreenPermissions(warehousesRouterBase, MASTER_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.warehouseAttachments);
  await db.delete(schema.warehouseAvailableDays);
  await db.delete(schema.warehouses);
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
  const res = await warehousesRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const postJson = (path: string, body: unknown) =>
  call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("倉庫マスタの応答が shared の定義に合う(検査フラグ on)", () => {
  it("POST /register の応答は registerWarehouseResponseSchema に合う", async () => {
    const res = await postJson("/register", { id: "WH1", name: "倉庫1", email: null });
    expect(res.status).toBe(200);
    expect(v.safeParse(registerWarehouseResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET / (配列)の応答は warehouseListResponseSchema に合う(空・1件あり・添付と受付可能日あり)", async () => {
    const empty = await call("/");
    expect(empty.status).toBe(200);
    expect(v.safeParse(warehouseListResponseSchema, await empty.json()).success).toBe(true);

    await postJson("/register", { id: "WH1", name: "倉庫1", email: null });
    await db.insert(schema.warehouseAvailableDays).values({
      id: "DAY1",
      warehouseId: "WH1",
      availabledayOfWeek: "MON",
      timeSlotMemo: null,
      createdBy: "EMP001",
      createdAt: new Date(),
      updatedBy: "EMP001",
      updatedAt: new Date(),
    });
    await db.insert(schema.warehouseAttachments).values({
      id: "ATT1",
      warehouseId: "WH1",
      fileName: "a.pdf",
      storageType: "EXTERNAL_LINK",
      externalUrl: "https://example.com/a.pdf",
      fileType: "OTHER",
      uploadedById: "EMP001",
      uploadedAt: new Date(),
    });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(warehouseListResponseSchema, body).success).toBe(true);
  });

  it("GET /?page&limit の応答({data, pagination})は warehouseListResponseSchema に合う", async () => {
    await postJson("/register", { id: "WH1", name: "倉庫1", email: null });
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("pagination");
    expect(v.safeParse(warehouseListResponseSchema, body).success).toBe(true);
  });
});

describe("倉庫の status は active・temporary・suspended の3つだけ受け付ける", () => {
  it("登録で status に3つ以外を送ると 400", async () => {
    const res = await postJson("/register", { id: "WH2", name: "倉庫2", email: null, status: "deleted" });
    expect(res.status).toBe(400);
  });

  it("更新で status に3つ以外を送ると 400 で、既存の行は変わらない", async () => {
    await postJson("/register", { id: "WH3", name: "倉庫3", email: null });
    const before = await db.select().from(schema.warehouses).where(eq(schema.warehouses.id, "WH3")).get();
    const res = await call("/WH3", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "倉庫3", email: null, status: "deleted" }),
    });
    expect(res.status).toBe(400);
    const row = await db.select().from(schema.warehouses).where(eq(schema.warehouses.id, "WH3")).get();
    expect(row?.status).toBe(before?.status);
  });

  it("CSV で3つ以外の status の行があると、全行とも書き込まず 400", async () => {
    const csv = "id,name,status\nCSV1,倉庫A,active\nCSV2,倉庫B,bogus\n";
    const res = await postJson("/bulk-register", { csvData: csv });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain("3行目");
    const rows = await db.select().from(schema.warehouses).all();
    expect(rows.length).toBe(0);
  });

  it("POST /:id/suspend の後の DELETE /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "WH1", name: "倉庫1", email: null });
    expect((await call("/WH1/suspend", { method: "POST" })).status).toBe(200);
    const res = await call("/WH1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register (CSV取込) (1件) の応答は successMessageResponseSchema に合う", async () => {
    const res = await postJson("/bulk-register", { csvData: "id,name,status\nWH-CSV,倉庫CSV,active\n" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });
});

describe("倉庫マスタの更新・無効化・添付アップロードの応答が shared の定義に合う(検査フラグ on)", () => {
  it("PUT /:id の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "WH1", name: "倉庫1", email: null });
    const res = await call("/WH1", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "倉庫1(改)", email: null, status: "active" }) });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/suspend の応答は successMessageResponseSchema に合う", async () => {
    await postJson("/register", { id: "WH1", name: "倉庫1", email: null });
    const res = await call("/WH1/suspend", { method: "POST" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /upload (添付ファイル) の応答は attachmentUploadResponseSchema に合う", async () => {
    const form = new FormData();
    form.append("file", new File(["dummy"], "a.pdf", { type: "application/pdf" }));
    const res = await call("/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(v.safeParse(attachmentUploadResponseSchema, await res.json()).success).toBe(true);
  });

});
