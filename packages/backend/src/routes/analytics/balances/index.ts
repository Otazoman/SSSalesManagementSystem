import { Hono } from "hono";
import type { Env } from "../../../types/env";
import { respondError } from "../../../platform/http/error-handler";

// 売掛・買掛の残高(GET /api/analytics/balances)。API は後の段階で追加する
export const analyticsBalancesRouter = new Hono<{ Bindings: Env }>();

analyticsBalancesRouter.onError((err, c) => respondError(c, err));
