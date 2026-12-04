import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createDb } from "../../../platform/db/create-db";
import { shipmentsAnalyticsQuerySchema, shipmentsAnalyticsResponseSchema } from "shared/analytics/shipments";
import { getMovementsAnalytics } from "../movements/movements.service";

// 出荷の分析(GET /api/analytics/shipments)。読み取りのみ。権限は画面(analytics_shipments)の read
export const analyticsShipmentsRouter = new Hono<{ Bindings: Env }>();

analyticsShipmentsRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_shipments");

analyticsShipmentsRouter.get(
  "/",
  describeApiRoute({
    summary: "出荷の分析",
    tags: ["analytics"],
    query: shipmentsAnalyticsQuerySchema,
    responseSchema: shipmentsAnalyticsResponseSchema,
    permission: permission.read,
    responses: {
      200: {
        description:
          "出荷日(日本時間)の期間で、承認済み(APPROVED)の出荷の明細を集計した結果。数量は明細の出荷数量(品目ごとに単位が違うため、行の数量は違う単位を足した値になりうる)。件数は出荷伝票の数。担当者は出荷に紐づく受注の担当者。compare=true の時は前年の同じ期間の数量を付ける",
        schema: shipmentsAnalyticsResponseSchema,
      },
      400: { description: "条件が不正(日付の形式・開始日と終了日の前後・groupBy・movementType の値など)" },
    },
  }),
  vValidator("query", shipmentsAnalyticsQuerySchema, validationHook()),
  async (c) => {
    const query = c.req.valid("query");
    const result = await getMovementsAnalytics(createDb(c.env.DB), "shipment", query);
    return c.json(result);
  },
);
