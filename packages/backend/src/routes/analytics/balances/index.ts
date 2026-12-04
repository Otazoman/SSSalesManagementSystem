import { Hono } from "hono";
import * as v from "valibot";
import type { Env } from "../../../types/env";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { BalancesQuerySchema, balancesResponseSchema } from "shared/analytics/balances";
import { todayJst } from "shared/date/jst-date";
import { loadBalances } from "./balances.repository";

// 売掛・買掛の残高(GET /api/analytics/balances)。画面(analytics_balances)の read 権限で確かめる
const permission = screenPermissions("analytics_balances");

export const analyticsBalancesRouter = new Hono<{ Bindings: Env }>();

analyticsBalancesRouter.onError((err, c) => respondError(c, err));

analyticsBalancesRouter.get(
  "/",
  describeApiRoute({
    summary: "売掛・買掛の残高(基準日時点・取引先ごと・経過日数の区分(売上日・仕入日からと支払期日からの両方)、未請求の売上・仮受/仮払を含む。売掛の期日は請求日を締め日とみなして求める)",
    tags: ["analytics-balances"],
    query: BalancesQuerySchema,
    responseSchema: balancesResponseSchema,
    permission: permission.read,
    responses: {
      200: { description: "残高の行(取引先ごと)と合計。kind=payable の時は注記(notes)を含む" },
      400: { description: "基準日・種類の指定が不正" },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(BalancesQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    const asOf = parsed.output.asOf ?? todayJst();
    return c.json(await loadBalances(c.env.DB, parsed.output.kind, asOf));
  },
);
