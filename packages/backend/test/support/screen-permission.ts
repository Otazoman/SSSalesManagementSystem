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
