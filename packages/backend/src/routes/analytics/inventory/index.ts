import { Hono } from "hono";
import * as v from "valibot";
import type { Env } from "../../../types/env";
import { respondError } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createDb } from "../../../platform/db/create-db";
import {
  analyticsAbcResponseSchema,
  analyticsBacklogResponseSchema,
  analyticsPurchaseBacklogResponseSchema,
  analyticsStockResponseSchema,
} from "shared/analytics/inventory";
import {
  analyticsAbcQuerySchema,
  analyticsBacklogQuerySchema,
  analyticsPurchaseBacklogQuerySchema,
  analyticsStockQuerySchema,
} from "./inventory.schema";
import { getAbc, getBacklog, getPurchaseBacklog, getStock } from "./inventory.service";

// 注残・在庫の分析(GET /api/analytics/inventory)。画面(analytics_inventory)の閲覧の権限で使う
export const analyticsInventoryRouter = new Hono<{ Bindings: Env }>();

analyticsInventoryRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_inventory").read;

// 受注残: 承認済み受注の明細で、まだ出荷していないもの
analyticsInventoryRouter.get(
  "/backlog",
  describeApiRoute({
    summary: "受注残の一覧(承認済み受注の明細の、受注数量 − 出荷済み数量 > 0)",
    tags: ["analytics"],
    permission,
    query: analyticsBacklogQuerySchema,
    responseSchema: analyticsBacklogResponseSchema,
    responses: {
      200: { description: "受注残の配列", schema: analyticsBacklogResponseSchema },
      400: { description: "入力不備(日付の形式・期間の順序)" },
    },
  }),
  async (c) => {
    const query = v.parse(analyticsBacklogQuerySchema, c.req.query());
    return c.json(await getBacklog(createDb(c.env.DB), query));
  },
);

// 発注残: 承認済み発注の明細で、まだ入荷していないもの(納期超過の印を付ける)
analyticsInventoryRouter.get(
  "/purchase-backlog",
  describeApiRoute({
    summary: "発注残の一覧(承認済み発注の明細の、発注数量 − 入荷済数量 > 0)",
    tags: ["analytics"],
    permission,
    query: analyticsPurchaseBacklogQuerySchema,
    responseSchema: analyticsPurchaseBacklogResponseSchema,
    responses: {
      200: { description: "発注残の配列", schema: analyticsPurchaseBacklogResponseSchema },
      400: { description: "入力不備(日付の形式・発注日の順序・納期超過のみの指定)" },
    },
  }),
  async (c) => {
    const query = v.parse(analyticsPurchaseBacklogQuerySchema, c.req.query());
    return c.json(await getPurchaseBacklog(createDb(c.env.DB), query));
  },
);

// 在庫: 品目ごとの在庫数量・引当・有効在庫・最後に動いた日(金額は出さない)
analyticsInventoryRouter.get(
  "/stock",
  describeApiRoute({
    summary: "品目ごとの在庫(在庫数量・引当済み・有効在庫・最後に動いた日・評価単価・在庫金額)",
    tags: ["analytics"],
    permission,
    query: analyticsStockQuerySchema,
    responseSchema: analyticsStockResponseSchema,
    responses: {
      200: { description: "品目ごとの在庫の配列", schema: analyticsStockResponseSchema },
      400: { description: "入力不備(日数の形式・評価の方法・総平均法の期間)" },
    },
  }),
  async (c) => {
    const query = v.parse(analyticsStockQuerySchema, c.req.query());
    return c.json(await getStock(createDb(c.env.DB), query));
  },
);

// ABC分析: 期間の純売上(basis=sales)または純仕入(basis=purchases)を品目ごとに並べ、累積比率で A・B・C に分ける
analyticsInventoryRouter.get(
  "/abc",
  describeApiRoute({
    summary: "品目ごとの純売上・純仕入のABC分析(期間の金額を多い順に、累積比率で A・B・C。basis で売上か仕入かを選ぶ)",
    tags: ["analytics"],
    permission,
    query: analyticsAbcQuerySchema,
    responseSchema: analyticsAbcResponseSchema,
    responses: {
      200: { description: "ABC分析の結果", schema: analyticsAbcResponseSchema },
      400: { description: "入力不備(日付の形式・期間の順序・基準の指定)" },
    },
  }),
  async (c) => {
    const query = v.parse(analyticsAbcQuerySchema, c.req.query());
    return c.json(await getAbc(createDb(c.env.DB), query));
  },
);
