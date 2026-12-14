import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createDb } from "../../../platform/db/create-db";
import {
  purchaseRequestsAnalyticsQuerySchema,
  purchaseRequestsAnalyticsResponseSchema,
} from "shared/analytics/purchase-requests";
import { getPurchaseRequestsAnalytics } from "./purchase-requests.service";

// 購買申請の分析(GET /api/analytics/purchase-requests)。読み取りのみ。権限は画面(analytics_purchase_requests)の read
export const analyticsPurchaseRequestsRouter = new Hono<{ Bindings: Env }>();

analyticsPurchaseRequestsRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_purchase_requests");

analyticsPurchaseRequestsRouter.get(
  "/",
  describeApiRoute({
    summary: "購買申請の分析",
    tags: ["analytics"],
    query: purchaseRequestsAnalyticsQuerySchema,
    responseSchema: purchaseRequestsAnalyticsResponseSchema,
    permission: permission.read,
    responses: {
      200: {
        description:
          "期間(日本時間の申請日 = 登録日時)の承認済み(APPROVED)の購買申請の明細を集計した結果。金額は数量 × 見積単価(税抜)、件数は購買申請の数。部門は申請部署。compare=true の時は前年の同じ期間の金額を付ける",
        schema: purchaseRequestsAnalyticsResponseSchema,
      },
      400: { description: "条件が不正(日付の形式・開始日と終了日の前後・groupBy の値など)" },
    },
  }),
  vValidator("query", purchaseRequestsAnalyticsQuerySchema, validationHook()),
  async (c) => {
    const query = c.req.valid("query");
    const result = await getPurchaseRequestsAnalytics(createDb(c.env.DB), query);
    return c.json(result);
  },
);
