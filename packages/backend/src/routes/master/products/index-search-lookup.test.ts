import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { productsRouter as productsRouterBase } from "./index";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// PERF-13: 候補検索(keyword)・一括取得(by-ids)・読み取り照合(by-scan-code)の検査
const productsRouter = asUserWithScreenPermissions(productsRouterBase, MASTER_SCREEN_RESOURCES);
const db = drizzle(env.DB, { schema });

beforeEach(async () => {
  await db.delete(schema.stocks);
  await db.delete(schema.itemPrices);
  await db.delete(schema.itemStructures);
  await db.delete(schema.itemAttachments);
  await db.delete(schema.items);
  await db.delete(schema.units);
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
  await db.insert(schema.units).values({
    code: "pcs",
    name: "個",
    createdBy: "user-001",
    createdAt: now,
    updatedBy: "user-001",
    updatedAt: now,
  });
  const items: Array<{ id: string; name: string; productBarcode?: string | null; status?: string }> = [
    { id: "ITEM-A", name: "鉄板A", productBarcode: "4900000000011", status: "active" },
    { id: "ITEM-B", name: "ボルト", productBarcode: null, status: "active" },
    { id: "ABC-1", name: "ナット", productBarcode: "ZZ-777", status: "suspended" },
    { id: "ITEM-C", name: "ワッシャ", productBarcode: "  4900000000022  ", status: "active" },
    { id: "ITEM-D", name: "旧ネジ", productBarcode: "4900000000033", status: "suspended" },
    { id: "ITEM-E", name: "予備", productBarcode: "   ", status: "active" },
  ];
  for (const it of items) {
    await db.insert(schema.items).values({
      id: it.id,
      name: it.name,
      baseUnitCode: "pcs",
      productBarcode: it.productBarcode ?? null,
      status: it.status ?? "active",
      createdBy: "user-001",
      createdAt: now,
      updatedBy: "user-001",
      updatedAt: now,
    });
  }
});

async function get(path: string) {
  const ctx = createExecutionContext();
  const res = await productsRouter.request(path, {}, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

type ListItem = { id: string; name: string; status: string; productBarcode: string | null; attachments: unknown[] };

describe("GET / の keyword(候補検索)", () => {
  it("品目コードに含まれる行を返す(大文字小文字は区別しない)", async () => {
    const res = await get("/?keyword=abc&limit=20&page=1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: ListItem[] };
    expect(body.data.map((p) => p.id)).toEqual(["ABC-1"]);
  });

  it("品目名に含まれる行を返す", async () => {
    const res = await get("/?keyword=ボル");
    const body = (await res.json()) as ListItem[];
    expect(body.map((p) => p.id)).toEqual(["ITEM-B"]);
  });

  it("商品バーコードに含まれる行を返す", async () => {
    const res = await get("/?keyword=ZZ-7");
    const body = (await res.json()) as ListItem[];
    expect(body.map((p) => p.id)).toEqual(["ABC-1"]);
  });

  it("status=active と組み合わせると、有効な品目だけに絞られる(AND)", async () => {
    const res = await get("/?keyword=ITEM&status=active");
    const body = (await res.json()) as ListItem[];
    expect(body.map((p) => p.id).sort()).toEqual(["ITEM-A", "ITEM-B", "ITEM-C", "ITEM-E"]);
    expect(body.every((p) => p.status === "active")).toBe(true);
  });

  it("keyword を付けなければ従来どおり全件(suspended を含む)", async () => {
    const res = await get("/?status=all");
    const body = (await res.json()) as ListItem[];
    expect(body).toHaveLength(6);
  });

  it("page/limit と併用すると件数(pagination.total)も keyword で絞られる", async () => {
    const res = await get("/?keyword=ITEM&status=active&page=1&limit=2");
    const body = (await res.json()) as { data: ListItem[]; pagination: { total: number } };
    expect(body.data).toHaveLength(2);
    expect(body.pagination.total).toBe(4);
  });
});

describe("GET /by-ids", () => {
  it("一覧と同じ形の品目を返す(順番は問わない・状態は問わない)", async () => {
    const listRes = await get("/?status=all&sortBy=id&sortOrder=asc");
    const list = (await listRes.json()) as ListItem[];
    const res = await get("/by-ids?ids=ITEM-D,ITEM-A");
    expect(res.status).toBe(200);
    const body = (await res.json()) as ListItem[];
    expect(body.map((p) => p.id).sort()).toEqual(["ITEM-A", "ITEM-D"]);
    const expectedA = list.find((p) => p.id === "ITEM-A");
    expect(body.find((p) => p.id === "ITEM-A")).toEqual(expectedA);
    expect(body.find((p) => p.id === "ITEM-A")).toHaveProperty("attachments");
    expect(body.find((p) => p.id === "ITEM-A")).toHaveProperty("standardSalesPrice");
  });

  it("存在しないコードは含めない・空指定は空配列", async () => {
    const res = await get("/by-ids?ids=NOPE,ITEM-B");
    const body = (await res.json()) as ListItem[];
    expect(body.map((p) => p.id)).toEqual(["ITEM-B"]);
    const empty = await get("/by-ids?ids=");
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual([]);
    const none = await get("/by-ids");
    expect(await none.json()).toEqual([]);
  });

  it("200件を超えると 400 と説明文を返す(200件ちょうどは通る)", async () => {
    const over = Array.from({ length: 201 }, (_, i) => `X-${i}`).join(",");
    const res = await get(`/by-ids?ids=${over}`);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.success).toBe(false);
    expect(body.message).toContain("200件まで");

    const exact = Array.from({ length: 200 }, (_, i) => `X-${i}`).join(",");
    const ok = await get(`/by-ids?ids=${exact}`);
    expect(ok.status).toBe(200);
  });
});

describe("GET /by-scan-code", () => {
  it("商品バーコード(前後の空白を除いた値)で見つかる", async () => {
    const res = await get("/by-scan-code?code=4900000000022");
    const body = (await res.json()) as { product: ListItem | null };
    expect(body.product?.id).toBe("ITEM-C");
    expect(body.product).toHaveProperty("attachments");
  });

  it("商品バーコードが無い品目は、品目コードで見つかる", async () => {
    const res = await get("/by-scan-code?code=ITEM-B");
    const body = (await res.json()) as { product: ListItem | null };
    expect(body.product?.id).toBe("ITEM-B");
  });

  it("バーコードが空白だけの品目も、品目コードで見つかる", async () => {
    const res = await get("/by-scan-code?code=ITEM-E");
    const body = (await res.json()) as { product: ListItem | null };
    expect(body.product?.id).toBe("ITEM-E");
  });

  it("商品バーコードが登録されている品目は、品目コードでは見つからない", async () => {
    const res = await get("/by-scan-code?code=ITEM-A");
    const body = (await res.json()) as { product: ListItem | null };
    expect(body.product).toBeNull();
  });

  it("バーコードの一致を品目コードの一致より優先する", async () => {
    // ABC-1 は商品バーコード ZZ-777 を持つ(有効にして、バーコードで一致する状態にする)
    await db.update(schema.items).set({ status: "active" }).where(eq(schema.items.id, "ABC-1"));
    await db.insert(schema.items).values({
      id: "ZZ-777",
      name: "別の品目",
      baseUnitCode: "pcs",
      status: "active",
      createdBy: "user-001",
      createdAt: new Date(),
      updatedBy: "user-001",
      updatedAt: new Date(),
    });
    const res = await get("/by-scan-code?code=ZZ-777");
    const body = (await res.json()) as { product: ListItem | null };
    expect(body.product?.id).toBe("ABC-1");
  });

  it("無効(suspended)な品目は、バーコードでも品目コードでも見つからない", async () => {
    const byBarcode = (await (await get("/by-scan-code?code=4900000000033")).json()) as { product: unknown };
    expect(byBarcode.product).toBeNull();
    const byId = (await (await get("/by-scan-code?code=ABC-1")).json()) as { product: unknown };
    expect(byId.product).toBeNull();
  });

  it("見つからない時は 200 で product が null", async () => {
    const res = await get("/by-scan-code?code=NOT-EXIST");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ product: null });
  });

  it("コードが空(空白だけを含む)の時は product が null", async () => {
    const res = await get("/by-scan-code?code=%20%20");
    expect(await res.json()).toEqual({ product: null });
  });
});
