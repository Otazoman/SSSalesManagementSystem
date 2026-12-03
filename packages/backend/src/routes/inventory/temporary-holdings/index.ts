import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { TemporaryHoldingsRepository } from "./temporary-holdings.repository";
import { TemporaryHoldingsService } from "./temporary-holdings.service";
import { createRequestScope } from "../../../platform/http/request-scope";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
// TSK-008: 書き込みの API の画面の権限(docs/development/api-permission-map.md)
import { auditPermission } from "../inventory-permissions";
import { describeApiRoute, describeListRoute, describeCsvDownloadRoute } from "../../../platform/openapi/describe-route";
import { todayJst } from "shared/date/jst-date";
import {
  AdjustTemporaryHoldingSchema,
  MoveTemporaryHoldingToStockSchema,
  ReceiveTemporaryHoldingSchema,
  ReleaseTemporaryHoldingSchema,
  SearchTemporaryHoldingsQuerySchema,
  temporaryHoldingListResponseSchema,
  temporaryHoldingDetailResponseSchema,
  temporaryHoldingReceiveResponseSchema,
  temporaryHoldingMovementResponseSchema,
  temporaryHoldingMoveToStockResponseSchema,
  temporaryHoldingRemoveResponseSchema,
} from "./temporary-holdings.schema";
import type { AppContext } from "../../../platform/http/app-context";

// REQ-011(2): 一時保管の台帳(在庫・棚卸管理の「一時保管」タブ)
const temporaryHoldingsRouter = new Hono<{ Bindings: Env }>();
temporaryHoldingsRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext) => {
  const repo = new TemporaryHoldingsRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  return new TemporaryHoldingsService(repo, scope);
};

temporaryHoldingsRouter.get(
  "/",
  describeListRoute({
    responseSchema: temporaryHoldingListResponseSchema,
    summary: "一時保管の一覧",
    tags: ["temporary-holdings"],
    query: SearchTemporaryHoldingsQuerySchema,
    itemDescription: "一時保管(承認待ちの増減 pendingQuantity つき)",
  }),
  async (c) => {
    const parsed = v.safeParse(SearchTemporaryHoldingsQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).list(parsed.output));
  },
);

temporaryHoldingsRouter.get(
  "/csv-download",
  describeCsvDownloadRoute({ summary: "一時保管のCSVダウンロード", tags: ["temporary-holdings"] }),
  async (c) => {
    const parsed = v.safeParse(SearchTemporaryHoldingsQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    const csv = await getService(c).exportCsv(parsed.output);
    return c.body(csv, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="temporary_holdings_export_${todayJst()}.csv"`,
    });
  },
);

temporaryHoldingsRouter.get(
  "/:id",
  describeApiRoute({
    responseSchema: temporaryHoldingDetailResponseSchema,
    summary: "一時保管の詳細(動きの履歴つき)",
    tags: ["temporary-holdings"],
    responses: { 200: { description: "一時保管" }, 404: { description: "見つからない" } },
  }),
  async (c) => c.json(await getService(c).getDetail(c.req.param("id"))),
);

temporaryHoldingsRouter.post(
  "/receive",
  describeApiRoute({
    responseSchema: temporaryHoldingReceiveResponseSchema,
    permission: auditPermission.create,
    summary: "一時保管への受入(承認フローがあれば申請)",
    tags: ["temporary-holdings"],
    json: ReceiveTemporaryHoldingSchema,
    responses: { 200: { description: "受入成功" }, 400: { description: "入力エラー・承認の申請に失敗" } },
  }),
  async (c) => {
    const parsed = v.safeParse(ReceiveTemporaryHoldingSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).receive(c, parsed.output));
  },
);

temporaryHoldingsRouter.post(
  "/:id/release",
  describeApiRoute({
    responseSchema: temporaryHoldingMovementResponseSchema,
    permission: auditPermission.update,
    summary: "一時保管からの払出(承認フローがあれば申請)",
    tags: ["temporary-holdings"],
    json: ReleaseTemporaryHoldingSchema,
    responses: { 200: { description: "払出成功" }, 400: { description: "残りを超える等" }, 404: { description: "見つからない" } },
  }),
  async (c) => {
    const parsed = v.safeParse(ReleaseTemporaryHoldingSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).release(c, c.req.param("id"), parsed.output));
  },
);

temporaryHoldingsRouter.post(
  "/:id/adjust",
  describeApiRoute({
    responseSchema: temporaryHoldingMovementResponseSchema,
    permission: auditPermission.update,
    summary: "一時保管の数量の調整(承認フローがあれば申請)",
    tags: ["temporary-holdings"],
    json: AdjustTemporaryHoldingSchema,
    responses: { 200: { description: "調整成功" }, 400: { description: "マイナスになる等" }, 404: { description: "見つからない" } },
  }),
  async (c) => {
    const parsed = v.safeParse(AdjustTemporaryHoldingSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).adjust(c, c.req.param("id"), parsed.output));
  },
);

temporaryHoldingsRouter.post(
  "/:id/move-to-stock",
  describeApiRoute({
    responseSchema: temporaryHoldingMoveToStockResponseSchema,
    permission: auditPermission.update,
    summary: "一時保管の自社品を品目マスタの品目として在庫へ移す(残りの数量で入庫を作る)",
    tags: ["temporary-holdings"],
    json: MoveTemporaryHoldingToStockSchema,
    responses: { 200: { description: "入庫を作成(承認が有効なら申請)" }, 400: { description: "預り品・承認待ちがある等" }, 404: { description: "見つからない" } },
  }),
  async (c) => {
    const parsed = v.safeParse(MoveTemporaryHoldingToStockSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).moveToStock(c, c.req.param("id"), parsed.output));
  },
);

temporaryHoldingsRouter.delete(
  "/:id",
  describeApiRoute({
    responseSchema: temporaryHoldingRemoveResponseSchema,
    permission: auditPermission.delete,
    summary: "一時保管の削除(確定した動きが無い行だけ)",
    tags: ["temporary-holdings"],
    responses: { 200: { description: "削除成功" }, 400: { description: "確定・承認待ちの動きがある" }, 404: { description: "見つからない" } },
  }),
  async (c) => c.json(await getService(c).remove(c.req.param("id"))),
);

export { temporaryHoldingsRouter };
