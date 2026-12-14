import { Hono } from "hono";
import type { Env } from "../../types/env";
import { respondError } from "../../platform/http/error-handler";
import { analyticsQuotesRouter } from "./quotes/index";
import { analyticsOrdersRouter } from "./orders/index";
import { analyticsPurchaseRequestsRouter } from "./purchase-requests/index";
import { analyticsPurchaseOrdersRouter } from "./purchase-orders/index";
import { analyticsSalesRouter } from "./sales/index";
import { analyticsPurchasesRouter } from "./purchases/index";
import { analyticsExtractRouter } from "./extract/index";
import { analyticsBalancesRouter } from "./balances/index";
import { analyticsInventoryRouter } from "./inventory/index";
import { analyticsItemCategoriesRouter } from "./item-categories/index";
import { analyticsReceiptsRouter } from "./receipts/index";
import { analyticsShipmentsRouter } from "./shipments/index";

// 分析(/api/analytics)。各画面の API は画面ごとのフォルダに置き、ここでつなぐ。
// 画面の権限(read)は各 API の describeApiRoute の permission で確かめる
export const analyticsRouter = new Hono<{ Bindings: Env }>();

analyticsRouter.onError((err, c) => respondError(c, err));

analyticsRouter.route("/quotes", analyticsQuotesRouter);
analyticsRouter.route("/orders", analyticsOrdersRouter);
analyticsRouter.route("/purchase-requests", analyticsPurchaseRequestsRouter);
analyticsRouter.route("/purchase-orders", analyticsPurchaseOrdersRouter);
analyticsRouter.route("/sales", analyticsSalesRouter);
analyticsRouter.route("/purchases", analyticsPurchasesRouter);
analyticsRouter.route("/extract", analyticsExtractRouter);
analyticsRouter.route("/balances", analyticsBalancesRouter);
analyticsRouter.route("/inventory", analyticsInventoryRouter);
analyticsRouter.route("/item-categories", analyticsItemCategoriesRouter);
analyticsRouter.route("/receipts", analyticsReceiptsRouter);
analyticsRouter.route("/shipments", analyticsShipmentsRouter);
