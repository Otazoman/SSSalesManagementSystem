import { describe, it, expect } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { quotesRouter } from "./quotes/index";
import { salesOrdersRouter } from "./orders/index";
import { salesInvoicesRouter } from "./invoices/index";
import { billingRouter } from "./billing/index";
import { cashReceiptsRouter } from "./cash-receipts/index";
import { dealsRouter } from "./deals/index";
import { seedUserWithScreenPermissions } from "../../../test/support/screen-permission";

/**
 * TSK-008 段階2: 販売の書き込みの API が、対応表(docs/development/api-permission-map.md)どおりの画面の権限を
 * サーバーで確かめていることを固定する。業務の処理の中身(成功した時の結果)は各ルーターのテストで確かめる
 */

type Router = { request: (input: string, init?: RequestInit, env?: unknown, ctx?: ExecutionContext) => Response | Promise<Response> };
type Action = "create" | "update" | "delete";
type Route = [method: "POST" | "PUT" | "DELETE", path: string, action: Action];

const ROUTERS: { name: string; router: Router; resource: string; routes: Route[] }[] = [
  {
    name: "/api/quotes",
    router: quotesRouter,
    resource: "sales_quotes",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/QT-X", "update"],
      ["DELETE", "/QT-X", "delete"],
      ["POST", "/QT-X/submit-for-approval", "update"],
      ["POST", "/QT-X/request-deletion", "delete"],
      ["POST", "/bulk-send-email", "update"],
      ["POST", "/QT-X/send-email", "update"],
      ["POST", "/QT-X/mark-lost", "update"],
      ["POST", "/QT-X/cancel-lost", "update"],
    ],
  },
  {
    name: "/api/sales-orders",
    router: salesOrdersRouter,
    resource: "sales_orders",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/SO-X", "update"],
      ["DELETE", "/SO-X", "delete"],
      ["POST", "/SO-X/submit-for-approval", "update"],
      ["POST", "/SO-X/submit-update", "update"],
      ["POST", "/SO-X/retry-backorder", "update"],
      ["POST", "/SO-X/request-deletion", "delete"],
      ["POST", "/bulk-send-email", "update"],
      ["POST", "/bulk-shipment-execute", "update"],
      ["POST", "/SO-X/send-email", "update"],
    ],
  },
  {
    name: "/api/sales-invoices",
    router: salesInvoicesRouter,
    resource: "sales_invoices",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/SI-X", "update"],
      ["DELETE", "/SI-X", "delete"],
      ["POST", "/SI-X/submit-for-approval", "update"],
      ["POST", "/SI-X/request-deletion", "delete"],
      ["POST", "/bulk-send-email", "update"],
      ["POST", "/SI-X/send-email", "update"],
    ],
  },
  {
    name: "/api/sales-billing",
    router: billingRouter,
    resource: "sales_billing",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/payment-receipts/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["DELETE", "/BL-X", "delete"],
      ["POST", "/BL-X/submit-for-approval", "update"],
      ["POST", "/BL-X/payment-receipts", "create"],
      ["POST", "/BL-X/send-email", "update"],
      ["POST", "/bulk-send-email", "update"],
    ],
  },
  {
    name: "/api/sales-cash-receipts",
    router: cashReceiptsRouter,
    resource: "sales_billing",
    routes: [
      ["POST", "/register", "create"],
      ["POST", "/CR-X/link", "update"],
      ["DELETE", "/CR-X", "delete"],
    ],
  },
  {
    name: "/api/sales-deals",
    router: dealsRouter,
    resource: "sales_deals",
    routes: [
      ["POST", "/prospect-contacts", "update"],
      ["PUT", "/prospect-contacts/PC-X", "update"],
      ["DELETE", "/prospect-contacts/PC-X", "delete"],
      ["POST", "/register", "create"],
      ["POST", "/bulk-register", "create"],
      ["PUT", "/DL-X", "update"],
      ["DELETE", "/DL-X", "delete"],
      ["PUT", "/DL-X/tasks/T-X/done", "update"],
      ["POST", "/DL-X/attachments", "update"],
      ["DELETE", "/DL-X/attachments/A-X", "update"],
    ],
  },
];

async function call(router: Router, method: string, path: string, cookie?: string) {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  const res = await router.request(path, { method, headers, body: method === "DELETE" ? undefined : "{}" }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("TSK-008 段階2: 販売の書き込みの API の画面の権限", () => {
  for (const { name, router, resource, routes } of ROUTERS) {
    describe(name, () => {
      for (const [method, path, action] of routes) {
        it(`${method} ${path} は ${resource}:${action} が要る(未ログイン 401・参照だけ 403・権限があれば通る)`, async () => {
          expect((await call(router, method, path)).status).toBe(401);

          // テストごとに別のユーザー・ロールにする(ロールの権限が前のテストから残らないように)
          const key = `${resource}-${method}-${path}`;

          const readOnly = await seedUserWithScreenPermissions(`read-only:${key}`, [`${resource}:read`]);
          const denied = await call(router, method, path, readOnly);
          expect(denied.status).toBe(403);
          expect(await denied.json()).toMatchObject({ success: false });

          // 他の操作の権限だけでは通らない(例: 登録の API に更新の権限だけ)
          const others = (["create", "update", "delete"] as const).filter((a) => a !== action).map((a) => `${resource}:${a}`);
          const otherActions = await seedUserWithScreenPermissions(`other-actions:${key}`, [`${resource}:read`, ...others]);
          expect((await call(router, method, path, otherActions)).status).toBe(403);

          // 必要な権限があれば権限の確認は通る(その先の業務の結果は、対象が無い・入力の不備などで 400・404 などになる)
          const allowed = await seedUserWithScreenPermissions(`allowed:${key}`, [`${resource}:${action}`]);
          const passed = await call(router, method, path, allowed);
          expect([401, 403]).not.toContain(passed.status);
        });
      }
    });
  }
});
