import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../src/db/schema";
import { signSessionToken } from "../../src/platform/auth/session-token";

// TSK-008: 画面の権限を確かめる API のテスト用。ユーザー・ロール・権限(例: "sales_orders:create")を用意し、そのユーザーのログインの cookie を返す。
// roleId に "admin" を渡すとシステム管理者(全ての権限)になる。ロールの権限の KV のキャッシュは消してから用意する
export async function seedUserWithScreenPermissions(
  userId: string,
  permissionIds: string[],
  roleId = `role-${userId}`,
): Promise<string> {
  const db = drizzle(env.DB, { schema });
  const now = new Date();
  await db
    .insert(schema.users)
    .values({ id: userId, employeeNumber: `EMP-${userId}`, email: `${userId}@example.com`, name: userId, createdAt: now, updatedAt: now })
    .onConflictDoNothing();
  await db.insert(schema.roles).values({ id: roleId, name: roleId, createdAt: now }).onConflictDoNothing();
  for (const permissionId of permissionIds) {
    const [resource, action] = permissionId.split(":");
    await db.insert(schema.permissions).values({ id: permissionId, resource, action, name: permissionId }).onConflictDoNothing();
    await db.insert(schema.rolePermissions).values({ roleId, permissionId }).onConflictDoNothing();
  }
  await db.insert(schema.userRoles).values({ userId, roleId, departmentSurrogateId: null }).onConflictDoNothing();
  await env.KV_PERMISSIONS.delete(`role_permissions:${roleId}`);
  return sessionCookieOf(userId, roleId);
}

/** ログインの cookie(署名付きのセッション) */
export async function sessionCookieOf(userId: string, roleId = "general_user"): Promise<string> {
  const token = await signSessionToken(
    { userId, employeeNumber: `EMP-${userId}`, name: userId, role: roleId, deptName: "", companyName: "", isAuditEnabled: false },
    await env.SESSION_SECRET.get(),
    3600,
  );
  return `session_token=${token}`;
}

/** 画面の create・read・update・delete の権限ID(例: "sales_orders:create") */
export function screenPermissionIds(...resources: string[]): string[] {
  return resources.flatMap((resource) => ["create", "read", "update", "delete"].map((action) => `${resource}:${action}`));
}

/** 販売の画面(TSK-008 段階2で書き込みを確かめるようにした画面) */
export const SALES_SCREEN_RESOURCES = ["sales_quotes", "sales_orders", "sales_invoices", "sales_billing", "sales_deals"];

/** 購買の画面(TSK-008 段階3で書き込みを確かめるようにした画面) */
export const PURCHASE_SCREEN_RESOURCES = ["purchase_requisitions", "purchase_orders", "purchase_receipts", "purchase_payment"];

/** 在庫の画面(TSK-008 段階4で書き込みを確かめるようにした画面) */
export const INVENTORY_SCREEN_RESOURCES = ["inventory_shipping", "inventory_receiving", "inventory_audit"];

/** マスタの画面(TSK-008 段階5で書き込みを確かめるようにした画面) */
export const MASTER_SCREEN_RESOURCES = [
  "master_accounts",
  "master_business_locations",
  "master_structures",
  "master_item_reorder_settings",
  "master_locations",
  "master_contacts",
  "master_partners",
  "master_prices",
  "master_products",
  "master_projects",
  "master_units",
  "master_warehouses",
];

/** 会計の画面(TSK-008 段階6で書き込みを確かめるようにした画面) */
export const ACCOUNTING_SCREEN_RESOURCES = [
  "accounting_journal",
  "accounting_journal_rules",
  "accounting_journal_export_format",
  "accounting_journal_edit",
];

/** その他の画面(TSK-008 段階7で書き込みを確かめるようにした画面) */
export const OTHER_SCREEN_RESOURCES = ["progress_overview"];

/** 書き込みを確かめるようにした業務の画面の全部(複数の業務をまたぐテスト・sampledata の取込で使う。段階を進めたら足す) */
export const BUSINESS_SCREEN_RESOURCES = [
  // TSK-029: sampledata の取込で書く画面(分析の品目の分類・在庫の期首の単価・消費税マスタ)
  "analytics_item_categories",
  "accounting_inventory_cost_closing",
  "admin_tax_categories",
  ...SALES_SCREEN_RESOURCES,
  ...PURCHASE_SCREEN_RESOURCES,
  ...INVENTORY_SCREEN_RESOURCES,
  ...MASTER_SCREEN_RESOURCES,
  ...ACCOUNTING_SCREEN_RESOURCES,
  ...OTHER_SCREEN_RESOURCES,
];

/**
 * TSK-008: 業務のテスト用。ロール(cookie のロールなど)に画面の権限を付ける。ロールの権限の KV のキャッシュに直接書くため、
 * DB のユーザー・ロールの行は増やさない(承認の流れなど、ロールの行を見る処理のテストに影響させないため)
 */
export async function grantScreenPermissionsToRole(roleId: string, resources: string[]): Promise<void> {
  await env.KV_PERMISSIONS.put(`role_permissions:${roleId}`, JSON.stringify(screenPermissionIds(...resources)));
}

type RequestableRouter = {
  request: (input: string, init?: RequestInit, env?: unknown, ctx?: ExecutionContext) => Response | Promise<Response>;
};

/**
 * TSK-008: 業務のテスト用。ログインして画面の権限を持つユーザー(cookie のロールは general_user)として router を呼ぶ。
 * 以前は cookie を付けずに書き込みの API を呼んでいたテストを、そのまま `router.request(...)` の形で使えるようにする
 */
export function asUserWithScreenPermissions<R extends RequestableRouter>(router: R, resources: string[], userId = "user-001") {
  return {
    async request(input: string, init: RequestInit = {}, e?: unknown, ctx?: ExecutionContext): Promise<Response> {
      await grantScreenPermissionsToRole("general_user", resources);
      const headers = new Headers(init.headers);
      if (!headers.has("Cookie")) headers.set("Cookie", await sessionCookieOf(userId));
      return router.request(input, { ...init, headers }, e, ctx);
    },
  };
}
