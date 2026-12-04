import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createDb } from "../../../platform/db/create-db";
import { purchasesAnalyticsQuerySchema, purchasesAnalyticsResponseSchema } from "shared/analytics/purchases";
import { getPurchasesAnalytics } from "./purchases.service";

// 仕入の分析(GET /api/analytics/purchases)。読み取りのみ。権限は画面(analytics_purchases)の read
export const analyticsPurchasesRouter = new Hono<{ Bindings: Env }>();

analyticsPurchasesRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_purchases");

analyticsPurchasesRouter.get(
  "/",
  describeApiRoute({
    summary: "仕入の分析",
    tags: ["analytics"],
    query: purchasesAnalyticsQuerySchema,
    responseSchema: purchasesAnalyticsResponseSchema,
    permission: permission.read,
    responses: {
      200: {
        description:
          "期間(日本時間の仕入日)の承認済み(APPROVED)の仕入を集計した結果。仕入・返品・値引・訂正の金額と、それを純額にした金額・数量を返す(返品・値引・訂正は負の値)。compare=true の時は前年の同じ期間の純仕入を付ける",
        schema: purchasesAnalyticsResponseSchema,
      },
      400: { description: "条件が不正(日付の形式・開始日と終了日の前後・groupBy の値など)" },
    },
  }),
  vValidator("query", purchasesAnalyticsQuerySchema, validationHook()),
  async (c) => {
    const query = c.req.valid("query");
    const result = await getPurchasesAnalytics(createDb(c.env.DB), query);
    return c.json(result);
  },
);
