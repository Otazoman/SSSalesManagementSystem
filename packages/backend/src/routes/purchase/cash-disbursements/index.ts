import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { CashDisbursementsRepository } from "./cash-disbursements.repository";
import { CashDisbursementsService } from "./cash-disbursements.service";
import {
  LinkCashDisbursementSchema,
  RegisterCashDisbursementSchema,
  SearchCashDisbursementsQuerySchema,
  cashDisbursementListResponseSchema,
  registerCashDisbursementResponseSchema,
} from "./cash-disbursements.schema";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { describeApiRoute, describeCsvDownloadRoute } from "../../../platform/openapi/describe-route";
import { todayJst } from "shared/date/jst-date";
import type { AppContext } from "../../../platform/http/app-context";
import { createRequestScope } from "../../../platform/http/request-scope";

import { cashDisbursementLinkResponseSchema, cashDisbursementRecordSchema } from "shared/purchase/cash-disbursements";
import { paymentDisbursementCancelResponseSchema } from "shared/purchase/payment-mutation";
import { successMessageResponseSchema } from "shared/validation/success-message";
const cashDisbursementsRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(purchase_payment)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("purchase_payment");

cashDisbursementsRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext) => {
  const repo = new CashDisbursementsRepository(c.env.DB);
  return new CashDisbursementsService(repo, createRequestScope(c, () => repo.getFallbackOperatorId(c)));
};

// ==========================================
// REQ-030 手順3b: 単体支払(支払を介さない支払。後から支払へ紐づけて消込)
// ==========================================
cashDisbursementsRouter.get(
  "/",
  describeApiRoute({
    summary: "単体支払の一覧(取引先・状態・期間で絞り込み)",
    tags: ["purchase-cash-disbursements"],
    query: SearchCashDisbursementsQuerySchema,
    responseSchema: cashDisbursementListResponseSchema,
    responses: { 200: { description: "支払の配列(支払日の新しい順)", schema: cashDisbursementListResponseSchema } },
  }),
  async (c) => {
    const parsed = v.safeParse(SearchCashDisbursementsQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).list(parsed.output, c.env.DB));
  },
);

cashDisbursementsRouter.get(
  "/csv-download",
  describeCsvDownloadRoute({ summary: "単体支払CSVダウンロード(検索条件を反映)", tags: ["purchase-cash-disbursements"] }),
  async (c) => {
    const parsed = v.safeParse(SearchCashDisbursementsQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    const csv = await getService(c).exportCsv(parsed.output);
    return c.body(csv, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="cash_disbursements_export_${todayJst()}.csv"`,
    });
  },
);

cashDisbursementsRouter.get(
  "/:id",
  describeApiRoute({
    summary: "単体支払の詳細",
    tags: ["purchase-cash-disbursements"],
    responseSchema: cashDisbursementRecordSchema,
    responses: { 200: { description: "支払", schema: cashDisbursementRecordSchema }, 404: { description: "存在しない" } },
  }),
  async (c) => c.json(await getService(c).getById(c.req.param("id"))),
);

cashDisbursementsRouter.post(
  "/register",
  describeApiRoute({
    permission: permission.create,
    summary: "単体支払の登録",
    tags: ["purchase-cash-disbursements"],
    json: RegisterCashDisbursementSchema,
    responseSchema: registerCashDisbursementResponseSchema,
    responses: { 200: { description: "登録成功({success, id})", schema: registerCashDisbursementResponseSchema }, 400: { description: "入力不正" } },
  }),
  async (c) => {
    const parsed = v.safeParse(RegisterCashDisbursementSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).register(parsed.output));
  },
);

cashDisbursementsRouter.post(
  "/:id/link",
  describeApiRoute({
    responseSchema: cashDisbursementLinkResponseSchema,
    permission: permission.update,
    summary: "単体支払を支払へ紐づけて消込する",
    tags: ["purchase-cash-disbursements"],
    json: LinkCashDisbursementSchema,
    responses: {
      200: { description: "消込結果(reconciledAmount / reconciliationStatus)" },
      400: { description: "取引先不一致・紐づけ済み等" },
      404: { description: "支払または支払が存在しない" },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(LinkCashDisbursementSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).link(c.req.param("id"), parsed.output));
  },
);

// REQ-030 手順2: 単体支払の紐づけの解除(承認機能が有効なら、紐づけで作った支払の取消の承認を申請)
cashDisbursementsRouter.post(
  "/:id/unlink",
  describeApiRoute({
    responseSchema: paymentDisbursementCancelResponseSchema,
    permission: permission.delete,
    summary: "単体支払の紐づけの解除",
    tags: ["purchase-cash-disbursements"],
    responses: {
      200: { description: "解除成功(承認機能が有効な時は取消の承認を申請)" },
      400: { description: "紐づけていない・承認申請中・取消申請中の支払" },
      404: { description: "存在しない" },
    },
  }),
  async (c) => c.json(await getService(c).unlink(c.req.param("id"))),
);

cashDisbursementsRouter.delete(
  "/:id",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.delete,
    summary: "未紐づけの単体支払を削除",
    tags: ["purchase-cash-disbursements"],
    responses: { 200: { description: "削除成功" }, 400: { description: "紐づけ済みは削除不可" }, 404: { description: "存在しない" } },
  }),
  async (c) => c.json(await getService(c).remove(c.req.param("id"))),
);

export { cashDisbursementsRouter };
