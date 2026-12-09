import { describe, it, expect, beforeAll } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../src/db/schema";
import { SCREEN_MASTER } from "../src/constants/screens";
import { IMPORT_ENDPOINTS, postCsv, sampleCsv } from "./support/csv-import";
import { queryCountingEnv } from "./support/query-counter";

/**
 * TSK-016: CSV の取込で D1 を使う回数が、行数によらず一定であることを確かめる。
 * Cloudflare の無料プランは、1回の呼び出しで D1 を使えるのが50回まで(db.batch() はまとめて1回)。
 * 1行ずつ DB を読み書きすると、行数が増えた時に上限を超えて失敗する(1行ずつ書く取込は、途中までの行が残る)。
 *
 * sampledata/ の CSV を推奨の順に全て取り込んだ後、対象の CSV を「前半の行だけ」と「全ての行」で取り込み直し、
 * 回数が同じことを確かめる。まとめて読み書きする形に直した取込を、COUNT_CONSTANT_FILES に加えていく。
 */
const MAX_QUERIES = 45; // 50回まで。余裕を5回見る

const COUNT_CONSTANT_FILES = [
  "units_import_sample.csv",
  "accounts_import_sample.csv",
  "departments_import.csv",
  "roles_import.csv",
  "role_permissions_import_sample.csv",
  "users_import.csv",
  "locations_import_sample.csv",
  "partners_import_sample.csv",
  "partner_contacts_import_sample.csv",
  "projects_import_sample.csv",
  "products_import_sample.csv",
  "product_prices_import_sample.csv",
  "products_bom_import_sample.csv",
  "item_reorder_settings_import_sample.csv",
  "approval_flows_import_sample.csv",
  "sales_deals_import_sample.csv",
  "billing_import_sample.csv",
  "warehouses_import_sample.csv",
  "quotes_import_sample.csv",
  "sales_orders_import_sample.csv",
  "sales_invoices_import_sample.csv",
  "purchase_orders_import_sample.csv",
  "purchase_recognitions_import_sample.csv",
];

const now = new Date("2026-09-01T00:00:00Z");
const lines = (file: string) => sampleCsv(file).split(/\r?\n/).filter((l) => l.trim() !== "");

beforeAll(async () => {
  // test/sampledata-import.test.ts と同じ前提(システム管理者・標準権限枠)
  const db = drizzle(env.DB, { schema });
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.insert(schema.users).values({ id: "user-admin", employeeNumber: "admin", email: "admin@example.com", name: "システム管理者", createdAt: now, updatedAt: now });
  const actions = [["menu", "メニュー表示"], ["read", "閲覧 (R)"], ["create", "登録 (C)"], ["update", "編集 (U)"], ["delete", "削除 (D)"]];
  const permissionRows = SCREEN_MASTER.flatMap((s) =>
    actions.map(([action, label]) => ({ id: `${s.resource}:${action}`, resource: s.resource, action, name: `${s.name} [${label}]`, description: null })),
  );
  for (let i = 0; i < permissionRows.length; i += 15) {
    await db.insert(schema.permissions).values(permissionRows.slice(i, i + 15));
  }
  // 取込の対象が参照するマスタ・伝票を揃えるため、サンプルを推奨の順(IMPORT_ENDPOINTS の順)に全て取り込む
  for (const [file, ep] of Object.entries(IMPORT_ENDPOINTS)) {
    const { status, body } = await postCsv(ep.url, sampleCsv(file), !!ep.json);
    if (status !== 200) throw new Error(`${file} の取込に失敗しました: ${JSON.stringify(body)}`);
  }
}, 120000);

describe("TSK-016: CSV の取込で D1 を使う回数は、行数によらず一定", () => {
  for (const file of COUNT_CONSTANT_FILES) {
    it(file, async () => {
      const ep = IMPORT_ENDPOINTS[file];
      const all = lines(file);
      const half = [all[0], ...all.slice(1, 1 + Math.ceil((all.length - 1) / 2))];
      expect(all.length - 1, "前半と全てで行数が違うこと").toBeGreaterThan(half.length - 1);

      const counted = async (csvLines: string[]) => {
        const counter = queryCountingEnv();
        const { status, body } = await postCsv(ep.url, csvLines.join("\n"), !!ep.json, counter.env);
        expect(status, JSON.stringify(body)).toBe(200);
        return counter.count;
      };
      const halfCount = await counted(half);
      const allCount = await counted(all);
      expect(allCount).toBe(halfCount);
      expect(allCount).toBeLessThanOrEqual(MAX_QUERIES);
    });
  }
});

// まとめて読む形にしたため、CSV の前の行で登録した内容は DB からは読めない。同じキーが2回ある時に、
// 後の行が前の行の内容を更新すること(以前と同じ結果)を確かめる
describe("TSK-016: 同じキーの行が CSV に2回ある時は、後の行で更新する", () => {
  const db = drizzle(env.DB, { schema });
  const post = (file: string, csvLines: string[]) => postCsv(IMPORT_ENDPOINTS[file].url, csvLines.join("\n"), false);

  it("単価: 同じ品目・種類・最小数量・取引先の行は1件になり、後の行の単価になる", async () => {
    const { status } = await post("product_prices_import_sample.csv", [
      lines("product_prices_import_sample.csv")[0],
      '"","ITEM-2001","PURCHASE","","77","100","PCS","active"',
      '"","ITEM-2001","PURCHASE","","77","200","PCS","active"',
    ]);
    expect(status).toBe(200);
    const prices = (await db.select().from(schema.itemPrices)).filter((p) => p.priceType === "PURCHASE" && p.minQuantity === 77);
    expect(prices.map((p) => p.unitPrice)).toEqual([200]);
  });

  it("部品構成: 同じ親・子・版の行が CSV に2行あれば、後の行を行番号付きの誤りで400にし、何も書かない", async () => {
    const { status, body } = await post("products_bom_import_sample.csv", [
      lines("products_bom_import_sample.csv")[0],
      '"","ITEM-2001","ITEM-1002","1","9.9","2026-01-01","","","active"',
      '"","ITEM-2001","ITEM-1002","3","9.9","2026-01-01","","",""',
    ]);
    expect(status).toBe(400);
    expect(body.message).toBe("3行目: 親 ITEM-2001 / 子 ITEM-1002 / 版 9.9 は2行目と重複しています(同じ親・子・版の構成は1つのCSVに1行だけ書けます)");
    const rows = (await db.select().from(schema.itemStructures)).filter((s) => s.revision === "9.9");
    expect(rows).toEqual([]);
  });

  it("発注点: 同じ品目・倉庫の行は1件になり、後の行の値になる", async () => {
    const { status } = await post("item_reorder_settings_import_sample.csv", [
      lines("item_reorder_settings_import_sample.csv")[0],
      '"ITEM-2002","WH-001","5","1",""',
      '"ITEM-2002","WH-001","8","2",""',
    ]);
    expect(status).toBe(200);
    const rows = (await db.select().from(schema.itemReorderSettings)).filter((s) => s.itemId === "ITEM-2002" && s.warehouseId === "WH-001");
    expect(rows.map((s) => [s.reorderPoint, s.safetyStock])).toEqual([[8, 2]]);
  });
});

// サンプルが1〜2行しか無い請求・支払と、取り込み直すと重複で断られる入金・支払の消込は、行を作って確かめる
describe("TSK-016: 請求・支払と、入金・支払の消込の取込で D1 を使う回数は、件数によらず一定", () => {
  const db = drizzle(env.DB, { schema });
  const BILLING_HEADER = lines("billing_import_sample.csv")[0];
  const PAYMENT_HEADER = lines("purchase_payments_import_sample.csv")[0];
  const billingRow = (id: string, total: number) =>
    `"${id}","テスト請求","CUST-0001","2026-09-30","PER_TRANSACTION","","","ISSUED","${total}","0","0","UNRECONCILED","","","",""`;
  const paymentRow = (id: string, total: number) =>
    `"${id}","テスト支払","SUPP-0001","2026-09-30","PER_TRANSACTION","","","ISSUED","${total}","0","0","UNRECONCILED","","","",""`;
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

  async function counted(file: string, csvLines: string[]) {
    const counter = queryCountingEnv();
    const { status, body } = await postCsv(IMPORT_ENDPOINTS[file].url, csvLines.join("\n"), false, counter.env);
    expect(status, JSON.stringify(body)).toBe(200);
    return counter.count;
  }

  it("請求: 2件でも20件でも同じ回数", async () => {
    const small = await counted("billing_import_sample.csv", [BILLING_HEADER, ...range(2).map((i) => billingRow(`BL-T-A${i}`, 1000))]);
    const large = await counted("billing_import_sample.csv", [BILLING_HEADER, ...range(20).map((i) => billingRow(`BL-T-B${i}`, 1000))]);
    expect(large).toBe(small);
    expect(large).toBeLessThanOrEqual(MAX_QUERIES);
  });

  it("支払: 2件でも20件でも同じ回数", async () => {
    const small = await counted("purchase_payments_import_sample.csv", [PAYMENT_HEADER, ...range(2).map((i) => paymentRow(`PAY-T-A${i}`, 1000))]);
    const large = await counted("purchase_payments_import_sample.csv", [PAYMENT_HEADER, ...range(20).map((i) => paymentRow(`PAY-T-B${i}`, 1000))]);
    expect(large).toBe(small);
    expect(large).toBeLessThanOrEqual(MAX_QUERIES);
  });

  it("入金消込: 2件でも20件でも同じ回数で、請求の消込額・消込状況を更新する", async () => {
    await counted("billing_import_sample.csv", [BILLING_HEADER, billingRow("BL-T-R1", 100000), billingRow("BL-T-R2", 100000)]);
    const RECEIPT_HEADER = lines("billing_payment_receipts_import_sample.csv")[0];
    const receipt = (headerId: string, i: number, amount: number) => `"${headerId}","2026-10-01","${amount}","BANK_TRANSFER","入金${i}"`;
    const small = await counted("billing_payment_receipts_import_sample.csv", [RECEIPT_HEADER, ...range(2).map((i) => receipt("BL-T-R1", i, 1000))]);
    const large = await counted("billing_payment_receipts_import_sample.csv", [
      RECEIPT_HEADER,
      ...range(18).map((i) => receipt("BL-T-R1", i + 100, 1000)),
      receipt("BL-T-R2", 1, 100000),
    ]);
    expect(large).toBe(small);
    expect(large).toBeLessThanOrEqual(MAX_QUERIES);
    const headers = Object.fromEntries((await db.select().from(schema.billingHeaders)).map((h) => [h.id, h]));
    expect([headers["BL-T-R1"].reconciledAmount, headers["BL-T-R1"].reconciliationStatus]).toEqual([20000, "PARTIALLY_RECONCILED"]);
    expect([headers["BL-T-R2"].reconciledAmount, headers["BL-T-R2"].reconciliationStatus]).toEqual([100000, "RECONCILED"]);
  });

  it("支払消込: 2件でも20件でも同じ回数で、支払の消込額・消込状況を更新する", async () => {
    await counted("purchase_payments_import_sample.csv", [PAYMENT_HEADER, paymentRow("PAY-T-R1", 100000), paymentRow("PAY-T-R2", 100000)]);
    const DISBURSEMENT_HEADER = lines("purchase_payment_disbursements_import_sample.csv")[0];
    const disbursement = (headerId: string, i: number, amount: number) => `"${headerId}","2026-10-01","${amount}","BANK_TRANSFER","支払${i}"`;
    const small = await counted("purchase_payment_disbursements_import_sample.csv", [DISBURSEMENT_HEADER, ...range(2).map((i) => disbursement("PAY-T-R1", i, 1000))]);
    const large = await counted("purchase_payment_disbursements_import_sample.csv", [
      DISBURSEMENT_HEADER,
      ...range(18).map((i) => disbursement("PAY-T-R1", i + 100, 1000)),
      disbursement("PAY-T-R2", 1, 100000),
    ]);
    expect(large).toBe(small);
    expect(large).toBeLessThanOrEqual(MAX_QUERIES);
    const headers = Object.fromEntries((await db.select().from(schema.paymentHeaders)).map((h) => [h.id, h]));
    expect([headers["PAY-T-R1"].reconciledAmount, headers["PAY-T-R1"].reconciliationStatus]).toEqual([20000, "PARTIALLY_RECONCILED"]);
    expect([headers["PAY-T-R2"].reconciledAmount, headers["PAY-T-R2"].reconciliationStatus]).toEqual([100000, "RECONCILED"]);
  });
});

// 在庫の取込は、画面が伝票ごとに分けて1件ずつ送る(frontend の _shared/csv-documents.ts)。
// 1件の伝票の明細が多くても、D1 を使う回数が明細の数によらず一定であることを確かめる
describe("TSK-016: 入庫・出庫の1件の伝票で D1 を使う回数は、明細の数によらず一定", () => {
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  async function counted(file: string, csvLines: string[]) {
    const counter = queryCountingEnv();
    const { status, body } = await postCsv(IMPORT_ENDPOINTS[file].url, csvLines.join("\n"), true, counter.env);
    expect(status, JSON.stringify(body)).toBe(200);
    return counter.count;
  }

  it("入庫: 明細2行でも20行でも同じ回数", async () => {
    const file = "stock_receipts_import_sample.csv";
    const row = (headerId: string, i: number) => `"${headerId}","2026-08-03","","","SUPP-0001","ITEM-1001","WH-002","LOC-C-01","LOT-Q${i}","1"`;
    const small = await counted(file, [lines(file)[0], ...range(2).map((i) => row("Q-RCPT-A", i))]);
    const large = await counted(file, [lines(file)[0], ...range(20).map((i) => row("Q-RCPT-B", i))]);
    expect(large).toBe(small);
    expect(large).toBeLessThanOrEqual(MAX_QUERIES);
  });

  it("出庫: 明細2行でも20行でも同じ回数", async () => {
    const file = "stock_shipments_import_sample.csv";
    const row = (headerId: string) => `"${headerId}","2026-08-20","","LOC-C-01","ITEM-1001","1","LOT-260803","NORMAL","CUST-0001"`;
    const small = await counted(file, [lines(file)[0], ...range(2).map(() => row("Q-SHIP-A"))]);
    const large = await counted(file, [lines(file)[0], ...range(20).map(() => row("Q-SHIP-B"))]);
    expect(large).toBe(small);
    expect(large).toBeLessThanOrEqual(MAX_QUERIES);
  });
});

// 受注を承認済みで取り込む時は、取込では引き当てず(画面が続けて受注ごとに再引当を呼ぶ)、回数が受注の数によらず一定
describe("TSK-016: 承認済みの受注の取込で D1 を使う回数は、受注の数によらず一定", () => {
  const db = drizzle(env.DB, { schema });
  const file = "sales_orders_import_sample.csv";
  const row = (id: string, inputType: string) =>
    `"${id}","テスト受注","CUST-0001","","","2026-10-01","APPROVED","1000","0","","","","","","ITEM-2001","製品X","","${inputType}","2","500","PCS","TAX_10","",""`;
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  async function counted(csvLines: string[]) {
    const counter = queryCountingEnv();
    const { status, body } = await postCsv(IMPORT_ENDPOINTS[file].url, csvLines.join("\n"), false, counter.env);
    expect(status, JSON.stringify(body)).toBe(200);
    return { count: counter.count, body: body as { reservationPendingOrderIds: string[] } };
  }

  it("2件でも20件でも同じ回数で、引き当てる受注の ID を返す", async () => {
    const small = await counted([lines(file)[0], ...range(2).map((i) => row(`SO-Q-A${i}`, "MASTER"))]);
    const large = await counted([lines(file)[0], ...range(20).map((i) => row(`SO-Q-B${i}`, "MASTER"))]);
    expect(large.count).toBe(small.count);
    expect(large.count).toBeLessThanOrEqual(MAX_QUERIES);
    expect(large.body.reservationPendingOrderIds).toHaveLength(20);
  });

  it("引き当てる明細(品目マスタの明細)だけを引当不足にする(直接入力の明細は 0 のまま)", async () => {
    await counted([lines(file)[0], row("SO-Q-M", "MASTER"), row("SO-Q-D", "DIRECT")]);
    const items = await db.select().from(schema.salesOrderItems);
    expect(items.find((i) => i.salesOrderId === "SO-Q-M")?.backorderedQuantity).toBe(2);
    expect(items.find((i) => i.salesOrderId === "SO-Q-D")?.backorderedQuantity).toBe(0);
  });
});

// 倉庫の取込は、倉庫の取引先も合わせて作る・直す。直送の倉庫の取引先を消す処理だけは、batch の後で1件ずつ行う
describe("TSK-016: 倉庫の取込", () => {
  const db = drizzle(env.DB, { schema });
  const file = "warehouses_import_sample.csv";
  const header = () => lines(file)[0];
  const row = (id: string, type: string) => {
    const cols = header().replace(/^\uFEFF/, "").split(",").map((h) => h.replace(/"/g, ""));
    const values: Record<string, string> = { id, name: `倉庫${id}`, warehouseType: type, status: "active" };
    return cols.map((h) => `"${values[h] ?? ""}"`).join(",");
  };
  async function counted(csvLines: string[]) {
    const counter = queryCountingEnv();
    const { status, body } = await postCsv(IMPORT_ENDPOINTS[file].url, csvLines.join("\n"), true, counter.env);
    expect(status, JSON.stringify(body)).toBe(200);
    return counter.count;
  }
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

  it("2件でも20件でも同じ回数で、倉庫の取引先も作る", async () => {
    const small = await counted([header(), ...range(2).map((i) => row(`WH-QA${i}`, "INTERNAL"))]);
    const large = await counted([header(), ...range(20).map((i) => row(`WH-QB${i}`, "INTERNAL"))]);
    expect(large).toBe(small);
    expect(large).toBeLessThanOrEqual(MAX_QUERIES);
    const partners = await db.select().from(schema.partners);
    expect(partners.filter((p) => p.id.startsWith("WH-QB") && p.type === "WAREHOUSE")).toHaveLength(20);
  });

  it("直送の倉庫に変えると、その倉庫の取引先を消す(使われていなければ)", async () => {
    await counted([header(), row("WH-QD1", "INTERNAL")]);
    expect((await db.select().from(schema.partners)).some((p) => p.id === "WH-QD1")).toBe(true);
    await counted([header(), row("WH-QD1", "DIRECT")]);
    expect((await db.select().from(schema.partners)).some((p) => p.id === "WH-QD1")).toBe(false);
  });
});
