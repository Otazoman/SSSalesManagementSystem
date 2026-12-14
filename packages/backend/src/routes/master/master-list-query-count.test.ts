import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import { queryCountingEnv } from "../../../test/support/query-counter";
import { ProductsRepository } from "./products/products.repository";
import { PartnersRepository } from "./partners/partners.repository";
import { WarehousesRepository } from "./warehouses/warehouses.repository";
import type { SearchProductsQuery } from "./products/products.schema";
import type { QueryInput } from "./partners/partners.repository";

// BUG-161: 品目・取引先・倉庫の一覧で、添付などを1件ずつ読まないこと。
// 件数を10件と60件にして、D1 への問い合わせの回数が同じになることを確かめる(件数に比例して増えると失敗する)
const db = drizzle(env.DB, { schema });
const now = new Date();
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

// 1文のバインド変数は100個までのため、小分けにして入れる
async function insertInChunks<T>(rows: T[], size: number, insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

beforeEach(async () => {
  // 品目が参照する科目・税区分・単位(外部キー)を用意する
  await db.insert(schema.accounts).values({ code: "ACC1", name: "品目", ...audit }).onConflictDoNothing();
  await db.insert(schema.units).values({ code: "PCS", name: "個", ...audit }).onConflictDoNothing();
  await db.insert(schema.taxCategories).values({ code: "TAX_10", name: "10%", taxType: "STANDARD", taxRate: 0.1, ...audit }).onConflictDoNothing();
  for (const table of [
    schema.itemAttachments,
    schema.items,
    schema.partnerBankAccounts,
    schema.partnerAttachments,
    schema.partners,
    schema.warehouseAvailableDays,
    schema.warehouseAttachments,
    schema.warehouses,
  ]) {
    await db.delete(table);
  }
});

// 件数 n の品目を入れ、品目の一覧を読んで、問い合わせ回数を返す
async function measureProducts(n: number) {
  await db.delete(schema.itemAttachments);
  await db.delete(schema.items);
  const items = Array.from({ length: n }, (_, i) => ({ id: `ITEM-${i}`, name: `品目${i}`, baseUnitCode: "PCS", accountCode: "ACC1", ...audit }));
  await insertInChunks(items, 4, (chunk) => db.insert(schema.items).values(chunk));
  const atts = items.filter((_, i) => i % 10 === 0).flatMap((item) =>
    [`${item.id}-A`, `${item.id}-B`].map((id) => ({ id, itemId: item.id, fileName: `${id}.pdf`, storageType: "R2", fileType: "OTHER", uploadedById: "EMP001", uploadedAt: now })),
  );
  await insertInChunks(atts, 4, (chunk) => db.insert(schema.itemAttachments).values(chunk));

  const counter = queryCountingEnv();
  const rows = await new ProductsRepository(counter.env.DB).searchProducts({} as SearchProductsQuery);
  expect(rows).toHaveLength(n);
  const withAttachments = rows.filter((r) => r.attachments.length > 0);
  expect(withAttachments).toHaveLength(Math.ceil(n / 10));
  expect(rows.reduce((sum, r) => sum + r.attachments.length, 0)).toBe(atts.length);
  for (const r of rows) {
    const expected = atts.filter((a) => a.itemId === r.id).map((a) => a.id).sort();
    expect(r.attachments.map((a) => a.id).sort()).toEqual(expected);
  }
  return counter.count;
}

// 件数 n の取引先を入れ、取引先の一覧を読んで、問い合わせ回数を返す
async function measurePartners(n: number) {
  await db.delete(schema.partnerBankAccounts);
  await db.delete(schema.partnerAttachments);
  await db.delete(schema.partners);
  const partners = Array.from({ length: n }, (_, i) => ({ id: `P-${i}`, name: `取引先${i}`, creditLimit: 0, ...audit }));
  await insertInChunks(partners, 4, (chunk) => db.insert(schema.partners).values(chunk));
  const atts = partners.filter((_, i) => i % 10 === 0).flatMap((p) =>
    [`${p.id}-A`, `${p.id}-B`].map((id) => ({ id, partnerId: p.id, fileName: `${id}.pdf`, storageType: "R2", fileType: "OTHER", uploadedById: "EMP001", uploadedAt: now })),
  );
  await insertInChunks(atts, 4, (chunk) => db.insert(schema.partnerAttachments).values(chunk));
  const banks = partners.filter((_, i) => i % 5 === 0).map((p) => ({
    id: `${p.id}-BANK`,
    partnerId: p.id,
    bankName: "テスト銀行",
    branchName: "本店",
    accountNumber: "1234567",
    accountHolderName: "テスト",
    ...audit,
  }));
  await insertInChunks(banks, 4, (chunk) => db.insert(schema.partnerBankAccounts).values(chunk));

  const counter = queryCountingEnv();
  const rows = await new PartnersRepository(counter.env.DB).findMany({} as QueryInput);
  expect(rows).toHaveLength(n);
  expect(rows.reduce((sum, r) => sum + r.attachments.length, 0)).toBe(atts.length);
  expect(rows.reduce((sum, r) => sum + r.bankAccounts.length, 0)).toBe(banks.length);
  const bankOf = rows.find((r) => r.id === "P-0");
  expect(bankOf?.bankAccounts.map((b) => b.id)).toEqual(["P-0-BANK"]);
  return counter.count;
}

// 件数 n の倉庫を入れ、倉庫の一覧を読んで、問い合わせ回数を返す
async function measureWarehouses(n: number) {
  await db.delete(schema.warehouseAvailableDays);
  await db.delete(schema.warehouseAttachments);
  await db.delete(schema.warehouses);
  const warehouses = Array.from({ length: n }, (_, i) => ({ id: `WH-${i}`, name: `倉庫${i}`, ...audit }));
  await insertInChunks(warehouses, 4, (chunk) => db.insert(schema.warehouses).values(chunk));
  const days = warehouses.filter((_, i) => i % 3 === 0).map((w) => ({ id: `${w.id}-D`, warehouseId: w.id, availabledayOfWeek: "MON", ...audit }));
  await insertInChunks(days, 4, (chunk) => db.insert(schema.warehouseAvailableDays).values(chunk));
  const atts = warehouses.filter((_, i) => i % 10 === 0).map((w) => ({ id: `${w.id}-A`, warehouseId: w.id, fileName: "a.pdf", storageType: "R2", fileType: "OTHER", uploadedById: "EMP001", uploadedAt: now }));
  await insertInChunks(atts, 4, (chunk) => db.insert(schema.warehouseAttachments).values(chunk));

  const counter = queryCountingEnv();
  const rows = await new WarehousesRepository(counter.env.DB).findWarehouses({});
  expect(rows).toHaveLength(n);
  expect(rows.reduce((sum, r) => sum + r.availableDays.length, 0)).toBe(days.length);
  expect(rows.reduce((sum, r) => sum + r.attachments.length, 0)).toBe(atts.length);
  return counter.count;
}

describe("一覧の問い合わせ回数は件数によらない(BUG-161)", () => {
  it("品目一覧: 10件と60件で問い合わせ回数が同じ", async () => {
    const small = await measureProducts(10);
    const large = await measureProducts(60);
    expect(small).toBeGreaterThan(0);
    expect(large).toBe(small);
  });

  it("取引先一覧: 10件と60件で問い合わせ回数が同じ", async () => {
    const small = await measurePartners(10);
    const large = await measurePartners(60);
    expect(small).toBeGreaterThan(0);
    expect(large).toBe(small);
  });

  it("倉庫一覧: 10件と60件で問い合わせ回数が同じ", async () => {
    const small = await measureWarehouses(10);
    const large = await measureWarehouses(60);
    expect(small).toBeGreaterThan(0);
    expect(large).toBe(small);
  });
});
