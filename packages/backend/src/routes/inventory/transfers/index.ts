import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { StockTransfersService } from "./transfers.service";
import { createRequestScope } from "../../../platform/http/request-scope";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { createDb } from "../../../platform/db/create-db";
import type { AppContext } from "../../../platform/http/app-context";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
// TSK-008: 書き込みの API の画面の権限(docs/development/api-permission-map.md)
import { receivingPermission, shippingPermission } from "../inventory-permissions";
import { describeApiRoute, describeListRoute } from "../../../platform/openapi/describe-route";
import {
  CloseStockTransferSchema,
  CreateStockTransferSchema,
  ReceiveStockTransferSchema,
  SearchStockTransfersQuerySchema,
  stockTransferListResponseSchema,
  stockTransferInTransitResponseSchema,
  stockTransferDetailResponseSchema,
  stockTransferCreateResponseSchema,
  stockTransferReceiveResponseSchema,
  stockTransferCloseResponseSchema,
} from "./transfers.schema";

// REQ-006: 倉庫間移動(/api/stock-transfers)
const stockTransfersRouter = new Hono<{ Bindings: Env }>();
stockTransfersRouter.onError((err, c) => respondError(c, err));
const getService = (c: AppContext) =>
  new StockTransfersService(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))));

stockTransfersRouter.get(
  "/",
  describeListRoute({ responseSchema: stockTransferListResponseSchema, summary: "倉庫間移動の一覧", tags: ["stock-transfers"], query: SearchStockTransfersQuerySchema, itemDescription: "倉庫間移動(明細つき)" }),
  async (c) => {
    const parsed = v.safeParse(SearchStockTransfersQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).list(parsed.output));
  },
);

stockTransfersRouter.get(
  "/in-transit",
  describeApiRoute({ responseSchema: stockTransferInTransitResponseSchema, summary: "輸送中の在庫(品目・倉庫で絞り込める)", tags: ["stock-transfers"], responses: { 200: { description: "輸送中の明細" } } }),
  async (c) => c.json(await getService(c).listInTransit({ itemId: c.req.query("itemId"), warehouseId: c.req.query("warehouseId") })),
);

stockTransfersRouter.get(
  "/:id",
  describeApiRoute({ responseSchema: stockTransferDetailResponseSchema, summary: "倉庫間移動の詳細", tags: ["stock-transfers"], responses: { 200: { description: "倉庫間移動" }, 404: { description: "見つからない" } } }),
  async (c) => c.json(await getService(c).getDetail(c.req.param("id"))),
);

stockTransfersRouter.post(
  "/register",
  describeApiRoute({
    responseSchema: stockTransferCreateResponseSchema,
    permission: shippingPermission.create,
    summary: "倉庫間移動の作成(移動元の出庫、外部倉庫なら出荷指示・入荷指示を作る)",
    tags: ["stock-transfers"],
    json: CreateStockTransferSchema,
    responses: { 200: { description: "作成成功" }, 400: { description: "入力エラー・在庫不足等" } },
  }),
  async (c) => {
    const parsed = v.safeParse(CreateStockTransferSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).create(c, parsed.output));
  },
);

stockTransfersRouter.post(
  "/:id/receive",
  describeApiRoute({
    responseSchema: stockTransferReceiveResponseSchema,
    permission: receivingPermission.update,
    summary: "倉庫間移動の入庫(移動先が自社倉庫。分けて入庫できる)",
    tags: ["stock-transfers"],
    json: ReceiveStockTransferSchema,
    responses: { 200: { description: "入庫成功(承認が有効なら申請)" }, 400: { description: "残りを超える等" } },
  }),
  async (c) => {
    const parsed = v.safeParse(ReceiveStockTransferSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).receive(c, c.req.param("id"), parsed.output));
  },
);

stockTransfersRouter.post(
  "/:id/close",
  describeApiRoute({
    responseSchema: stockTransferCloseResponseSchema,
    permission: receivingPermission.update,
    summary: "倉庫間移動を差異で完了(届かない分を差異として記録。在庫は戻さない)",
    tags: ["stock-transfers"],
    json: CloseStockTransferSchema,
    responses: { 200: { description: "完了" }, 400: { description: "輸送中でない・承認待ちの入庫がある" } },
  }),
  async (c) => {
    const parsed = v.safeParse(CloseStockTransferSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).closeWithDifference(c.req.param("id"), parsed.output));
  },
);

export { stockTransfersRouter };
