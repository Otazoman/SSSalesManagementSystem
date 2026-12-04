import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { RefundsRepository } from "../../../platform/refunds/refunds.repository";
import { PurchaseRefundsService } from "./purchase-refunds.service";
import {
  RegisterPurchaseRefundSchema,
  SearchPurchaseRefundsQuerySchema,
  purchaseRefundListResponseSchema,
  registerPurchaseRefundResponseSchema,
} from "./purchase-refunds.schema";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import type { AppContext } from "../../../platform/http/app-context";
import { createRequestScope } from "../../../platform/http/request-scope";

import { successMessageResponseSchema } from "shared/validation/success-message";
// REQ-030 手順4b: 仕入先からの返金(単体支払・合計がマイナスの支払とつなぐ)。支払管理の画面(purchase_payment)の権限で確かめる
const purchaseRefundsRouter = new Hono<{ Bindings: Env }>();
const permission = screenPermissions("purchase_payment");

purchaseRefundsRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext) => {
  const repo = new RefundsRepository(c.env.DB);
  return new PurchaseRefundsService(repo, createRequestScope(c, () => repo.getFallbackOperatorId(c)));
};

purchaseRefundsRouter.get(
  "/",
  describeApiRoute({
    summary: "仕入先からの返金の一覧(取引先・元の伝票で絞り込み)",
    tags: ["purchase-refunds"],
    query: SearchPurchaseRefundsQuerySchema,
    responseSchema: purchaseRefundListResponseSchema,
    responses: { 200: { description: "返金の配列(返金日の新しい順)", schema: purchaseRefundListResponseSchema } },
  }),
  async (c) => {
    const parsed = v.safeParse(SearchPurchaseRefundsQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).list(parsed.output));
  },
);

purchaseRefundsRouter.post(
  "/register",
  describeApiRoute({
    permission: permission.create,
    summary: "仕入先からの返金の登録(支払消込の承認が有効な時は承認の申請)",
    tags: ["purchase-refunds"],
    json: RegisterPurchaseRefundSchema,
    responseSchema: registerPurchaseRefundResponseSchema,
    responses: {
      200: { description: "登録成功", schema: registerPurchaseRefundResponseSchema },
      400: { description: "返金できる残りを超える・合計がマイナスでない支払・紐づけ済みの単体支払など" },
      404: { description: "元の伝票が見つからない" },
    },
  }),
  async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = v.safeParse(RegisterPurchaseRefundSchema, body);
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).register(parsed.output));
  },
);

purchaseRefundsRouter.delete(
  "/:id",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.delete,
    summary: "仕入先からの返金の削除(仕訳にする前だけ)",
    tags: ["purchase-refunds"],
    responses: { 200: { description: "削除成功" }, 400: { description: "承認申請中・仕訳済み" }, 404: { description: "存在しない" } },
  }),
  async (c) => c.json(await getService(c).remove(c.req.param("id"))),
);

export { purchaseRefundsRouter };
