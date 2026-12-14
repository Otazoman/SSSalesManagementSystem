import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createDb } from "../../../platform/db/create-db";
import { salesAnalyticsQuerySchema, salesAnalyticsResponseSchema } from "shared/analytics/sales";
import { getSalesAnalytics } from "./sales.service";

// 売上・粗利の分析(GET /api/analytics/sales)。読み取りのみ。権限は画面(analytics_sales)の read
export const analyticsSalesRouter = new Hono<{ Bindings: Env }>();

analyticsSalesRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_sales");

analyticsSalesRouter.get(
  "/",
  describeApiRoute({
    summary: "売上・粗利の分析",
    tags: ["analytics"],
    query: salesAnalyticsQuerySchema,
    responseSchema: salesAnalyticsResponseSchema,
    permission: permission.read,
    responses: {
      200: {
        description:
          "期間(日本時間の売上日)の承認済みの売上を集計した結果。返品・値引・訂正は純額に含める。件数は伝票の数(種類を問わず。合計は伝票の全体の数)。粗利は仕入の期間平均単価で計算し、原価が分からない明細は原価不明として分けて返す。compare=true の時は前年の同じ期間の純売上を付ける",
        schema: salesAnalyticsResponseSchema,
      },
      400: { description: "条件が不正(日付の形式・開始日と終了日の前後・groupBy の値など)" },
    },
  }),
  vValidator("query", salesAnalyticsQuerySchema, validationHook()),
  async (c) => {
    const query = c.req.valid("query");
    const result = await getSalesAnalytics(createDb(c.env.DB), query);
    return c.json(result);
  },
);
