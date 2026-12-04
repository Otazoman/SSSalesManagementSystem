import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createDb } from "../../../platform/db/create-db";
import { receiptsAnalyticsQuerySchema, receiptsAnalyticsResponseSchema } from "shared/analytics/receipts";
import { getMovementsAnalytics } from "../movements/movements.service";

// 入荷の分析(GET /api/analytics/receipts)。読み取りのみ。権限は画面(analytics_receipts)の read
export const analyticsReceiptsRouter = new Hono<{ Bindings: Env }>();

analyticsReceiptsRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_receipts");

analyticsReceiptsRouter.get(
  "/",
  describeApiRoute({
    summary: "入荷の分析",
    tags: ["analytics"],
    query: receiptsAnalyticsQuerySchema,
    responseSchema: receiptsAnalyticsResponseSchema,
    permission: permission.read,
    responses: {
      200: {
        description:
          "入荷日(日本時間)の期間で、承認済み(APPROVED)の入荷の明細を集計した結果。数量は明細の入荷数量(品目ごとに単位が違うため、行の数量は違う単位を足した値になりうる)。件数は入荷伝票の数。担当者は入荷に紐づく発注の担当者。compare=true の時は前年の同じ期間の数量を付ける",
        schema: receiptsAnalyticsResponseSchema,
      },
      400: { description: "条件が不正(日付の形式・開始日と終了日の前後・groupBy・movementType の値など)" },
    },
  }),
  vValidator("query", receiptsAnalyticsQuerySchema, validationHook()),
  async (c) => {
    const query = c.req.valid("query");
    const result = await getMovementsAnalytics(createDb(c.env.DB), "receipt", query);
    return c.json(result);
  },
);
