import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createDb } from "../../../platform/db/create-db";
import { purchaseOrdersAnalyticsQuerySchema, purchaseOrdersAnalyticsResponseSchema } from "shared/analytics/purchase-orders";
import { getPurchaseOrdersAnalytics } from "./purchase-orders.service";

// 発注の分析(GET /api/analytics/purchase-orders)。読み取りのみ。権限は画面(analytics_purchase_orders)の read
export const analyticsPurchaseOrdersRouter = new Hono<{ Bindings: Env }>();

analyticsPurchaseOrdersRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_purchase_orders");

analyticsPurchaseOrdersRouter.get(
  "/",
  describeApiRoute({
    summary: "発注の分析",
    tags: ["analytics"],
    query: purchaseOrdersAnalyticsQuerySchema,
    responseSchema: purchaseOrdersAnalyticsResponseSchema,
    permission: permission.read,
    responses: {
      200: {
        description:
          "期間(日本時間の発注日)の承認済み(APPROVED)の発注の明細を集計した結果。金額は税抜の明細金額、件数は発注の数。compare=true の時は前年の同じ期間の金額を付ける",
        schema: purchaseOrdersAnalyticsResponseSchema,
      },
      400: { description: "条件が不正(日付の形式・開始日と終了日の前後・groupBy の値など)" },
    },
  }),
  vValidator("query", purchaseOrdersAnalyticsQuerySchema, validationHook()),
  async (c) => {
    const query = c.req.valid("query");
    const result = await getPurchaseOrdersAnalytics(createDb(c.env.DB), query);
    return c.json(result);
  },
);
