import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createDb } from "../../../platform/db/create-db";
import { quotesAnalyticsQuerySchema, quotesAnalyticsResponseSchema } from "shared/analytics/quotes";
import { getQuotesAnalytics } from "./quotes.service";

// 見積の分析(GET /api/analytics/quotes)。読み取りのみ。権限は画面(analytics_quotes)の read
export const analyticsQuotesRouter = new Hono<{ Bindings: Env }>();

analyticsQuotesRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_quotes");

analyticsQuotesRouter.get(
  "/",
  describeApiRoute({
    summary: "見積の分析",
    tags: ["analytics"],
    query: quotesAnalyticsQuerySchema,
    responseSchema: quotesAnalyticsResponseSchema,
    permission: permission.read,
    responses: {
      200: {
        description:
          "期間(日本時間の見積日)の承認済み(APPROVED)と失注(LOST)の見積の明細を集計した結果。金額は税抜の明細金額、件数は見積の数。compare=true の時は前年の同じ期間の金額を付ける",
        schema: quotesAnalyticsResponseSchema,
      },
      400: { description: "条件が不正(日付の形式・開始日と終了日の前後・groupBy の値など)" },
    },
  }),
  vValidator("query", quotesAnalyticsQuerySchema, validationHook()),
  async (c) => {
    const query = c.req.valid("query");
    const result = await getQuotesAnalytics(createDb(c.env.DB), query);
    return c.json(result);
  },
);
