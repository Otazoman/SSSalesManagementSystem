import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import type { Env } from "../../types/env";
import type { MiddlewareHandler } from "hono";
import type { SessionPayload } from "./session-token";
import { getSession } from "./get-session";
import { AuthRepository } from "../../routes/auth/auth.repository";
import type { AppContext } from "../http/app-context";

/** 画面の権限の操作(画面・権限マスタの create・read・update・delete) */
export type ScreenAction = "create" | "read" | "update" | "delete";

/** TSK-008: API に必要な画面の権限。describeApiRoute の permission に渡すと、ドキュメントと実際の確認の両方に使われる */
export interface ScreenPermission {
  /** 画面(constants/screens.ts の resource) */
  resource: string;
  action: ScreenAction;
  /** 権限が無い時の文言(省略時は共通の文言) */
  message?: string;
}

/** TSK-008: API に必要な画面の権限。配列の時は、どれか1つがあれば可 */
export type ScreenPermissionRequirement = ScreenPermission | readonly ScreenPermission[];

/** 配列にそろえる */
export function screenPermissionList(permission: ScreenPermissionRequirement): readonly ScreenPermission[] {
  return Array.isArray(permission) ? permission : [permission as ScreenPermission];
}

/**
 * TSK-008 段階9: リクエストの中身(本文・パス)で必要な権限が変わる API のための指定。
 * resolve の戻り値: 必要な権限 / `{ invalid: 文言 }`(確かめる画面が決まらない。400)/
 * undefined(入力の形が不正。権限は確かめず、処理側の入力の確認(400)に任せる。処理側が同じ条件で必ず 400 にする時だけ使う)
 */
export interface DynamicScreenPermission {
  resolve: (c: AppContext) => Promise<ScreenPermissionResolution> | ScreenPermissionResolution;
  /** ドキュメントに載せる、必要な権限の説明(例: 「本文の targetType の画面の、requestType に応じた権限」) */
  description: string;
}

export type ScreenPermissionResolution = ScreenPermissionRequirement | { invalid: string } | undefined;

/** describeApiRoute の permission に渡せるもの(固定の権限、どれか1つで可の配列、リクエストで決まる権限) */
export type ScreenPermissionSpec = ScreenPermissionRequirement | DynamicScreenPermission;

export function isDynamicScreenPermission(spec: ScreenPermissionSpec): spec is DynamicScreenPermission {
  return !Array.isArray(spec) && typeof (spec as DynamicScreenPermission).resolve === "function";
}

/**
 * TSK-008: ルーターごとに1回だけ画面を書き、API ごとには `permission.create` のように操作だけを指定するための組。
 * 例: const permission = screenPermissions("sales_orders"); … describeApiRoute({ …, permission: permission.update })
 */
export function screenPermissions(resource: string): Record<ScreenAction, ScreenPermission> {
  return {
    create: { resource, action: "create" },
    read: { resource, action: "read" },
    update: { resource, action: "update" },
    delete: { resource, action: "delete" },
  };
}

export const SCREEN_PERMISSION_DENIED_MESSAGE = "この操作をする権限がありません";

// ロール1件分の権限ID(例: "sales_quotes:update")を、KV のキャッシュ優先で取得する。
// auth/profile(画面の権限の表示)と、サーバー側の画面の権限の確認(hasScreenPermission)で同じものを使う。
// 読めない時は空(以前の AuthService.fetchPermissionsForRole と同じ)
export async function fetchPermissionsForRole(env: Env, roleId: string): Promise<string[]> {
  try {
    const cached: string[] | null = await env.KV_PERMISSIONS.get(`role_permissions:${roleId}`, { type: "json" });
    if (cached !== null) return cached;

    const rows = await drizzle(env.DB, { schema })
      .select({ pId: schema.rolePermissions.permissionId })
      .from(schema.rolePermissions)
      .where(eq(schema.rolePermissions.roleId, roleId));
    const fetched = rows.map((r) => r.pId);
    await env.KV_PERMISSIONS.put(`role_permissions:${roleId}`, JSON.stringify(fetched), { expirationTtl: 86400 });
    return fetched;
  } catch (kvErr) {
    console.error("[Profile API KV Permissions Fetch Error]", kvErr);
    return [];
  }
}

/**
 * PERF-07 B-4: ログインユーザーが、画面(screens.ts の resource)に対して action(create・read・update・delete)の権限を持つか。
 * 画面の権限の表示(auth/profile と use-page-permission.ts)と同じく、付与された全ロールの権限を合わせて判断し、
 * 管理者(admin)は全て可。ただし管理者かどうかは cookie のロールではなく、DB の今のロールで判断する(adminGuard と同じ)。
 * ロールが1つも付与されていない時は、cookie のロール(管理者以外)の権限で判断する(auth/profile と同じ)
 */
export async function hasScreenPermission(
  env: Env,
  session: SessionPayload,
  resource: string,
  action: "create" | "read" | "update" | "delete",
): Promise<boolean> {
  return hasAnyScreenPermission(env, session, [{ resource, action }]);
}

/**
 * TSK-008: permissions のどれか1つでも持っていれば true(判断の仕方は hasScreenPermission と同じ)。
 * ロール・権限の読み込みは1回だけにする
 */
export async function hasAnyScreenPermission(
  env: Env,
  session: SessionPayload,
  permissions: readonly Pick<ScreenPermission, "resource" | "action">[],
): Promise<boolean> {
  const relations = await new AuthRepository(env.DB).fetchUserMatrixRelations(session.userId, new Date());
  const roleIds =
    relations.length > 0
      ? Array.from(new Set(relations.map((r) => r.roleId)))
      : [session.role && session.role !== "admin" ? session.role : "general_user"];
  if (relations.length > 0 && roleIds.includes("admin")) return true;

  const permissionsByRole = await Promise.all(roleIds.map((roleId) => fetchPermissionsForRole(env, roleId)));
  const wanted = permissions.map((p) => `${p.resource}:${p.action}`);
  return permissionsByRole.some((granted) => wanted.some((id) => granted.includes(id)));
}

/**
 * TSK-008: 画面の権限を確かめるミドルウェア。ログインしていなければ 401、権限が無ければ 403(`{ success: false, message }`)。
 * 配列を渡すと、どれか1つの権限があれば通す(複数の画面から使う操作。例: 在庫の照会のタブの振替・返品・廃棄)。
 * DynamicScreenPermission を渡すと、リクエストごとに必要な権限を決める(決まらない時は 400)。
 * 普通は直接使わず、describeApiRoute の permission から使う(ドキュメントと確認を1か所で宣言するため)
 */
export function requireScreenPermission(spec: ScreenPermissionSpec): MiddlewareHandler {
  return async (c, next) => {
    const session = await getSession(c as AppContext);
    if (!session) return c.json({ success: false, message: "ログインが必要です" }, 401);

    const resolved = isDynamicScreenPermission(spec) ? await spec.resolve(c) : spec;
    if (resolved === undefined) return next();
    if (!Array.isArray(resolved) && "invalid" in resolved) {
      return c.json({ success: false, message: (resolved as { invalid: string }).invalid }, 400);
    }
    const permissions = screenPermissionList(resolved as ScreenPermissionRequirement);
    if (!(await hasAnyScreenPermission(c.env as Env, session, permissions))) {
      const message = permissions.find((p) => p.message)?.message ?? SCREEN_PERMISSION_DENIED_MESSAGE;
      return c.json({ success: false, message }, 403);
    }
    await next();
  };
}
