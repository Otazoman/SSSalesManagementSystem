import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import * as v from "valibot";
import { analyticsPurchaseOrdersRouter as analyticsPurchaseOrdersRouterBase } from "./index";
import { purchaseOrdersAnalyticsResponseSchema } from "shared/analytics/purchase-orders";
import { asUserWithScreenPermissions } from "../../../../test/support/screen-permission";
import { seedPurchaseOrdersFixtures } from "./purchase-orders.test-fixtures";
import { createDb } from "../../../platform/db/create-db";

// 発注の分析の実際の応答が shared の定義(valibot)に合うことを確かめる。ENABLE_RESPONSE_VALIDATION="true" で呼ぶ
const router = asUserWithScreenPermissions(analyticsPurchaseOrdersRouterBase, ["analytics_purchase_orders"]);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

beforeEach(async () => {
  await seedPurchaseOrdersFixtures(createDb(env.DB));
});

async function call(path: string) {
  const ctx = createExecutionContext();
  const res = await router.request(path, { method: "GET" }, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("発注の分析の応答が shared の定義に合う(検査フラグ on)", () => {
  it.each([
    "/?from=2026-04-01&to=2026-06-30",
    "/?from=2026-04-01&to=2026-06-30&groupBy=partner",
    "/?from=2026-04-01&to=2026-06-30&groupBy=item",
    "/?from=2026-04-01&to=2026-06-30&groupBy=person",
    "/?from=2026-04-01&to=2026-06-30&groupBy=department",
    "/?from=2026-04-01&to=2026-06-30&groupBy=month&compare=true",
    "/?from=2026-04-01&to=2026-06-30&groupBy=partner&compare=true&partnerId=P-1",
  ])("%s の応答は purchaseOrdersAnalyticsResponseSchema に合う", async (path) => {
    const res = await call(path);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(purchaseOrdersAnalyticsResponseSchema, body).success).toBe(true);
  });
});
