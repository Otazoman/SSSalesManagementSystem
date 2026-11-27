import { describe, it, expect } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { seedUserWithScreenPermissions } from "./screen-permission";

/**
 * TSK-008: 書き込みの API が、対応表(docs/development/api-permission-map.md)どおりの画面の権限をサーバーで確かめていることを固定するテストを作る。
 * 段階ごとのテスト(routes/<業務>/screen-permission.test.ts)から、ルーターと API の一覧を渡して使う。
 * 業務の処理の中身(成功した時の結果)は各ルーターのテストで確かめる
 */

type Router = { request: (input: string, init?: RequestInit, env?: unknown, ctx?: ExecutionContext) => Response | Promise<Response> };
type Action = "create" | "update" | "delete";
/**
 * [メソッド, パス(パラメータは存在しない値にする), 必要な操作, (省略可)どれか1つの権限があれば可とする画面の一覧]。
 * 4つ目を省略すると、ルーターの画面(resource)の権限だけで確かめる
 */
export type ScreenPermissionRoute = [method: "POST" | "PUT" | "DELETE", path: string, action: Action, anyOfResources?: string[]];

export interface ScreenPermissionRouterSpec {
  /** 表示用(例: "/api/quotes") */
  name: string;
  router: Router;
  /** 画面(constants/screens.ts の resource) */
  resource: string;
  routes: ScreenPermissionRoute[];
}

async function call(router: Router, method: string, path: string, cookie?: string) {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  const res = await router.request(path, { method, headers, body: method === "DELETE" ? undefined : "{}" }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** 各 API について、未ログインは 401、参照だけ・他の操作の権限だけは 403、必要な権限があれば権限の確認を通ることを確かめる */
export function describeScreenPermissionMap(title: string, specs: ScreenPermissionRouterSpec[]): void {
  describe(title, () => {
    for (const { name, router, resource, routes } of specs) {
      describe(name, () => {
        for (const [method, path, action, anyOfResources] of routes) {
          const resources = anyOfResources ?? [resource];
          const label = resources.map((r) => `${r}:${action}`).join(" か ");
          it(`${method} ${path} は ${label} が要る(未ログイン 401・参照だけ 403・権限があれば通る)`, async () => {
            expect((await call(router, method, path)).status).toBe(401);

            // テストごとに別のユーザー・ロールにする(ロールの権限が前のテストから残らないように)
            const key = `${resource}-${method}-${path}`;

            const readOnly = await seedUserWithScreenPermissions(`read-only:${key}`, resources.map((r) => `${r}:read`));
            const denied = await call(router, method, path, readOnly);
            expect(denied.status).toBe(403);
            expect(await denied.json()).toMatchObject({ success: false });

            // 他の操作の権限だけでは通らない(例: 登録の API に更新の権限だけ)
            const others = resources.flatMap((r) =>
              (["create", "update", "delete"] as const).filter((a) => a !== action).map((a) => `${r}:${a}`),
            );
            const otherActions = await seedUserWithScreenPermissions(`other-actions:${key}`, [...resources.map((r) => `${r}:read`), ...others]);
            expect((await call(router, method, path, otherActions)).status).toBe(403);

            // 必要な権限があれば権限の確認は通る(その先の業務の結果は、対象が無い・入力の不備などで 400・404 などになる)。
            // どれか1つで可の時は、画面ごとに1つずつ確かめる
            for (const r of resources) {
              const allowed = await seedUserWithScreenPermissions(`allowed:${r}:${key}`, [`${r}:${action}`]);
              const passed = await call(router, method, path, allowed);
              expect([401, 403], `${r}:${action} で通らない`).not.toContain(passed.status);
            }
          });
        }
      });
    }
  });
}
