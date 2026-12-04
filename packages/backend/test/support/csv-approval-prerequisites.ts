import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../src/db/schema";
import { SCREEN_MASTER } from "../../src/constants/screens";
import { importSampleCsv } from "./csv-import";

/**
 * 承認機能の CSV 取込テストの前提データを作る共通処理。
 * sampledata-import.test.ts の推奨取込順(マスタ → 在庫 → 販売 → 購買)と同じ順で、テスト対象の CSV の手前までを承認 OFF で取り込む。
 * 承認 ON の取込のテストでは、取り込み先の行が前提データに無い状態で、承認 ON の取込を1回だけ行う。
 */
const IMPORT_ORDER = [
  "units_import_sample.csv",
  "accounts_import_sample.csv",
  "departments_import.csv",
  "roles_import.csv",
  "role_permissions_import_sample.csv",
  "users_import.csv",
  "warehouses_import_sample.csv",
  "locations_import_sample.csv",
  "partners_import_sample.csv",
  "partner_contacts_import_sample.csv",
  "projects_import_sample.csv",
  "products_import_sample.csv",
  "product_prices_import_sample.csv",
  "products_bom_import_sample.csv",
  "item_reorder_settings_import_sample.csv",
  "approval_flows_import_sample.csv",
  "stock_receipts_import_sample.csv",
  "stock_shipments_import_sample.csv",
  "stock_audits_import_sample.csv",
  "stock_disposals_import_sample.csv",
  "stock_returns_import_sample.csv",
  "quotes_import_sample.csv",
  "sales_orders_import_sample.csv",
  "sales_invoices_import_sample.csv",
  "billing_import_sample.csv",
  "billing_payment_receipts_import_sample.csv",
  "purchase_requisitions_import_sample.csv",
  "purchase_orders_import_sample.csv",
  "purchase_recognitions_import_sample.csv",
  "purchase_payments_import_sample.csv",
  "purchase_payment_disbursements_import_sample.csv",
  "sales_deals_import_sample.csv",
  "progress_stage_owners_import_sample.csv",
];

const db = drizzle(env.DB, { schema });

/**
 * テストの間で DB の行が残るため、最初に呼んだ時点の各表の最大の rowid を覚えておき、その後に増えた行を消す。
 * マイグレーションで初期投入された行(税区分など)は残す。外部キーで消せない順番は、消せるまで繰り返す。
 */
let baselineRowids: Map<string, number> | null = null;

async function userTables(): Promise<string[]> {
  const rs = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'd1_%' AND name NOT LIKE '_cf_%'",
  ).all<{ name: string }>();
  return rs.results.map((r) => r.name);
}

async function resetToBaseline() {
  if (!baselineRowids) {
    baselineRowids = new Map();
    for (const t of await userTables()) {
      const r = await env.DB.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM "${t}"`).first<{ m: number }>();
      baselineRowids.set(t, Number(r?.m ?? 0));
    }
    return;
  }
  let pending = [...baselineRowids.keys()];
  for (let round = 0; round < 10 && pending.length > 0; round++) {
    const failed: string[] = [];
    for (const t of pending) {
      try {
        await env.DB.prepare(`DELETE FROM "${t}" WHERE rowid > ?`).bind(baselineRowids.get(t) ?? 0).run();
      } catch {
        failed.push(t);
      }
    }
    pending = failed;
  }
  if (pending.length > 0) throw new Error(`テストの後始末に失敗しました: ${pending.join(", ")}`);
}

/** 各テストの前に呼ぶ: DB を前の状態に戻し、設定を空にし、管理者ユーザーと画面の権限を入れる(sampledata-import.test.ts の beforeAll と同じ) */
export async function seedImportBaseline() {
  await resetToBaseline();
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  const now = new Date("2026-09-01T00:00:00Z");
  await db.insert(schema.users).values({ id: "user-admin", employeeNumber: "admin", email: "admin@example.com", name: "システム管理者", createdAt: now, updatedAt: now });
  const actions = [["menu", "メニュー表示"], ["read", "閲覧 (R)"], ["create", "登録 (C)"], ["update", "編集 (U)"], ["delete", "削除 (D)"]];
  const permissionRows = SCREEN_MASTER.flatMap((s) =>
    actions.map(([action, label]) => ({ id: `${s.resource}:${action}`, resource: s.resource, action, name: `${s.name} [${label}]`, description: null })),
  );
  // D1は1文100変数まで(1行5変数)のため、15行ずつ入れる
  for (let i = 0; i < permissionRows.length; i += 15) {
    await db.insert(schema.permissions).values(permissionRows.slice(i, i + 15));
  }
}

/** file の手前までの推奨取込順のCSVを、承認 OFF で取り込む(前提データ) */
export async function importPrerequisitesBefore(file: string) {
  const index = IMPORT_ORDER.indexOf(file);
  if (index < 0) throw new Error(`${file} が前提データの取込順(IMPORT_ORDER)にありません`);
  for (const prerequisite of IMPORT_ORDER.slice(0, index)) {
    await importSampleCsv(prerequisite);
  }
}

/** 表の行の内容(JSON)の集合。取込の前後で増えた行を見分けるのに使う */
export async function rowSnapshot(table: any): Promise<Array<Record<string, unknown>>> {
  return (await db.select().from(table)) as Array<Record<string, unknown>>;
}

export function newRows(before: Array<Record<string, unknown>>, after: Array<Record<string, unknown>>) {
  const seen = new Set(before.map((r) => JSON.stringify(r)));
  return after.filter((r) => !seen.has(JSON.stringify(r)));
}
