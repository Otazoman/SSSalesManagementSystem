import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createDb } from "../../../platform/db/create-db";
import { ordersAnalyticsQuerySchema, ordersAnalyticsResponseSchema } from "shared/analytics/orders";
import { getOrdersAnalytics } from "./orders.service";

// 受注の分析(GET /api/analytics/orders)。読み取りのみ。権限は画面(analytics_orders)の read
export const analyticsOrdersRouter = new Hono<{ Bindings: Env }>();

analyticsOrdersRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_orders");

analyticsOrdersRouter.get(
  "/",
  describeApiRoute({
    summary: "受注の分析",
    tags: ["analytics"],
    query: ordersAnalyticsQuerySchema,
    responseSchema: ordersAnalyticsResponseSchema,
    permission: permission.read,
    responses: {
      200: {
        description:
          "期間(日本時間の受注日)の承認済み(APPROVED)の受注の明細を集計した結果。金額は税抜の明細金額、件数は受注の数。compare=true の時は前年の同じ期間の金額を付ける",
        schema: ordersAnalyticsResponseSchema,
      },
      400: { description: "条件が不正(日付の形式・開始日と終了日の前後・groupBy の値など)" },
    },
  }),
  vValidator("query", ordersAnalyticsQuerySchema, validationHook()),
  async (c) => {
    const query = c.req.valid("query");
    const result = await getOrdersAnalytics(createDb(c.env.DB), query);
    return c.json(result);
  },
);
