import { Hono } from "hono";
import type { Env } from "../../../types/env";
import { respondError } from "../../../platform/http/error-handler";

// 売上・粗利の分析(GET /api/analytics/sales)。API は後の段階で追加する
export const analyticsSalesRouter = new Hono<{ Bindings: Env }>();

analyticsSalesRouter.onError((err, c) => respondError(c, err));
