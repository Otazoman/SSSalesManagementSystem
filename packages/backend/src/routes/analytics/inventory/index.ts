import { Hono } from "hono";
import type { Env } from "../../../types/env";
import { respondError } from "../../../platform/http/error-handler";

// 受注残・在庫の分析(GET /api/analytics/inventory)。API は後の段階で追加する
export const analyticsInventoryRouter = new Hono<{ Bindings: Env }>();

analyticsInventoryRouter.onError((err, c) => respondError(c, err));
