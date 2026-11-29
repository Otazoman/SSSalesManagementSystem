import { describe, it, expect, beforeAll } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../src/db/schema";
import * as journalSchema from "../src/db/journal-schema";
import * as routers from "../src/routes";
import { SCREEN_MASTER } from "../src/constants/screens";
import { IMPORT_ENDPOINTS, postCsv, sampleCsv } from "./support/csv-import";
import { grantScreenPermissionsToRole, sessionCookieOf, BUSINESS_SCREEN_RESOURCES } from "./support/screen-permission";

/**
 * TSK-018: 伝票は物理削除のまま。後の伝票とつながっている伝票・仕訳を作った売上/仕入は、理由付きの 400 で止める
 * (以前は DB の外部キーの制約で止まり「内部サーバーエラー」(500)だった。仕訳を作った売上/仕入は止まらずに消えた)。
 * sampledata/ を全て取り込んだ状態(伝票がつながっている)で、承認機能が無効の時の削除の申請(=その場で削除)を確かめる
 */
const db = drizzle(env.DB, { schema });
const now = new Date("2026-09-01T00:00:00Z");
const app = new Hono();
Object.entries(routers).forEach(([key, router]) => app.route(`/api/${key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()}`, router as never));

async function requestDeletion(url: string) {
  await grantScreenPermissionsToRole("general_user", BUSINESS_SCREEN_RESOURCES);
  const ctx = createExecutionContext();
  const res = await app.request(url, { method: "POST", headers: { Cookie: await sessionCookieOf("csv-import-test") } }, env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as { message?: string } };
}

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

const exists = async (table: any, id: string) => (await db.select().from(table)).some((r: any) => r.id === id);

describe("TSK-018: 後の伝票とつながっている伝票は、理由付きの 400 で止め、削除しない", () => {
  const cases: Array<[string, string, any, string, string]> = [
    ["見積(受注あり)", "/api/quotes/QT-2026-0001-1/request-deletion", schema.quotes, "QT-2026-0001-1", "この見積から受注が作られているため削除できません"],
    ["売上(請求済み)", "/api/sales-invoices/SI-2026-0001/request-deletion", schema.salesInvoices, "SI-2026-0001", "この売上は請求に含まれているため削除できません"],
    ["購買申請(発注あり)", "/api/purchase-requisitions/PR-2026-0001/request-deletion", schema.purchaseRequests, "PR-2026-0001", "この購買申請から発注が作られているため削除できません"],
    ["発注(仕入あり)", "/api/purchase-orders/PO-2026-0001/request-deletion", schema.orders, "PO-2026-0001", "この発注は仕入に計上されているため削除できません"],
    ["仕入(支払あり)", "/api/purchase-recognitions/PC-2026-0001/request-deletion", schema.purchaseRecognitions, "PC-2026-0001", "この仕入は支払に含まれているため削除できません"],
    ["仕入(返品の元)", "/api/purchase-recognitions/PC-2026-0002/request-deletion", schema.purchaseRecognitions, "PC-2026-0002", "この仕入を元にした返品・値引・赤伝があるため削除できません(仕入: PC-2026-0003)"],
  ];
  for (const [label, url, table, id, message] of cases) {
    it(label, async () => {
      const { status, body } = await requestDeletion(url);
      expect(status).toBe(400);
      expect(body.message).toContain(message);
      expect(await exists(table, id)).toBe(true);
    });
  }
});

describe("TSK-018: 仕訳を作った売上・仕入は、削除を止めて赤伝(訂正)を案内する", () => {
  const journal = (sourceType: string, sourceRefId: string) => ({
    id: crypto.randomUUID(),
    entryDate: now,
    description: "テスト",
    sourceType,
    sourceRefId,
    eventType: sourceType === "sales_invoice" ? "SALES" : "PURCHASE",
    totalDebitAmount: 100,
    totalCreditAmount: 100,
    postedById: "admin",
    postedAt: now,
  });

  it("売上(請求前・仕訳あり)", async () => {
    await drizzle(env.DB_JOURNAL, { schema: journalSchema }).insert(journalSchema.journalBatches).values(journal("sales_invoice", "SI-2026-0003"));
    const { status, body } = await requestDeletion("/api/sales-invoices/SI-2026-0003/request-deletion");
    expect(status).toBe(400);
    expect(body.message).toContain("この売上は仕訳を作成済みのため削除できません。訂正する場合は、赤伝(訂正)の売上を登録してください");
    expect(await exists(schema.salesInvoices, "SI-2026-0003")).toBe(true);
  });

  it("仕入(支払前・仕訳あり)", async () => {
    await drizzle(env.DB_JOURNAL, { schema: journalSchema }).insert(journalSchema.journalBatches).values(journal("purchase_recognition", "PC-2026-0003"));
    const { status, body } = await requestDeletion("/api/purchase-recognitions/PC-2026-0003/request-deletion");
    expect(status).toBe(400);
    expect(body.message).toContain("この仕入は仕訳を作成済みのため削除できません");
    expect(await exists(schema.purchaseRecognitions, "PC-2026-0003")).toBe(true);
  });

  it("つながりも仕訳も無い売上・仕入は、今までどおり削除できる", async () => {
    const invoiceResult = await requestDeletion("/api/sales-invoices/SI-2026-0004/request-deletion");
    expect(invoiceResult.status, JSON.stringify(invoiceResult.body)).toBe(200);
    expect(await exists(schema.salesInvoices, "SI-2026-0004")).toBe(false);
    const recognitionResult = await requestDeletion("/api/purchase-recognitions/PC-2026-0004/request-deletion");
    expect(recognitionResult.status, JSON.stringify(recognitionResult.body)).toBe(200);
    expect(await exists(schema.purchaseRecognitions, "PC-2026-0004")).toBe(false);
  });
});
