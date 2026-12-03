import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { RefundsRepository } from "../../../platform/refunds/refunds.repository";
import { RefundsService } from "./refunds.service";
import { createRequestScope } from "../../../platform/http/request-scope";
import {
  RegisterRefundSchema,
  SearchRefundsQuerySchema,
  refundListResponseSchema,
  registerRefundResponseSchema,
  deleteRefundResponseSchema,
} from "./refunds.schema";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import type { AppContext } from "../../../platform/http/app-context";

// REQ-030 手順4a: 得意先への返金(単体入金・合計がマイナスの請求とつなぐ)。請求管理の画面(sales_billing)の権限で確かめる
const refundsRouter = new Hono<{ Bindings: Env }>();
const permission = screenPermissions("sales_billing");

refundsRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext) => {
  const repo = new RefundsRepository(c.env.DB);
  return new RefundsService(repo, createRequestScope(c, () => repo.getFallbackOperatorId(c)));
};

refundsRouter.get(
  "/",
  describeApiRoute({
    summary: "得意先への返金の一覧(取引先・元の伝票で絞り込み)",
    tags: ["sales-refunds"],
    query: SearchRefundsQuerySchema,
    responseSchema: refundListResponseSchema,
    responses: { 200: { description: "返金の配列(返金日の新しい順)" } },
  }),
  async (c) => {
    const parsed = v.safeParse(SearchRefundsQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).list(parsed.output));
  },
);

refundsRouter.post(
  "/register",
  describeApiRoute({
    permission: permission.create,
    summary: "得意先への返金の登録(入金の承認が有効な時は承認の申請)",
    tags: ["sales-refunds"],
    json: RegisterRefundSchema,
    responseSchema: registerRefundResponseSchema,
    responses: {
      200: { description: "登録成功" },
      400: { description: "返金できる残りを超える・合計がマイナスでない請求・紐づけ済みの単体入金など" },
      404: { description: "元の伝票が見つからない" },
    },
  }),
  async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = v.safeParse(RegisterRefundSchema, body);
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).register(parsed.output));
  },
);

refundsRouter.delete(
  "/:id",
  describeApiRoute({
    permission: permission.delete,
    summary: "得意先への返金の削除(仕訳にする前だけ)",
    tags: ["sales-refunds"],
    responseSchema: deleteRefundResponseSchema,
    responses: { 200: { description: "削除成功" }, 400: { description: "承認申請中・仕訳済み" }, 404: { description: "存在しない" } },
  }),
  async (c) => c.json(await getService(c).remove(c.req.param("id"))),
);

export { refundsRouter };
