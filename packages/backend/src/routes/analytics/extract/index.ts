import { Hono } from "hono";
import type { Env } from "../../../types/env";
import { respondError } from "../../../platform/http/error-handler";

// 伝票データの抽出(GET /api/analytics/extract)。API は後の段階で追加する
export const analyticsExtractRouter = new Hono<{ Bindings: Env }>();

analyticsExtractRouter.onError((err, c) => respondError(c, err));
