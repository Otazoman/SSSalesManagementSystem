import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { CashReceiptsRepository } from "./cash-receipts.repository";
import { CashReceiptsService } from "./cash-receipts.service";
import { createRequestScope } from "../../../platform/http/request-scope";
import {
  LinkCashReceiptSchema,
  RegisterCashReceiptSchema,
  SearchCashReceiptsQuerySchema,
  cashReceiptListResponseSchema,
  cashReceiptRecordSchema,
  registerCashReceiptResponseSchema,
  deleteCashReceiptResponseSchema,
} from "./cash-receipts.schema";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { describeApiRoute, describeCsvDownloadRoute } from "../../../platform/openapi/describe-route";
import { todayJst } from "shared/date/jst-date";
import type { AppContext } from "../../../platform/http/app-context";

import { cashReceiptLinkResponseSchema } from "shared/sales/cash-receipts";
import { billingPaymentReceiptCancelResponseSchema } from "shared/sales/billing-mutation";
const cashReceiptsRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(sales_billing)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("sales_billing");

cashReceiptsRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext) => {
  const repo = new CashReceiptsRepository(c.env.DB);
  return new CashReceiptsService(repo, createRequestScope(c, () => repo.getFallbackOperatorId(c)));
};

// ==========================================
// 追加要望L-1-a: 単体入金(請求を介さない入金。後から請求へ紐づけて消込)
// ==========================================
cashReceiptsRouter.get(
  "/",
  describeApiRoute({
    summary: "単体入金の一覧(取引先・状態・期間で絞り込み)",
    tags: ["sales-cash-receipts"],
    query: SearchCashReceiptsQuerySchema,
    responseSchema: cashReceiptListResponseSchema,
    responses: { 200: { description: "入金の配列(入金日の新しい順)" } },
  }),
  async (c) => {
    const parsed = v.safeParse(SearchCashReceiptsQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).list(parsed.output, c.env.DB));
  },
);

cashReceiptsRouter.get(
  "/csv-download",
  describeCsvDownloadRoute({ summary: "単体入金CSVダウンロード(検索条件を反映)", tags: ["sales-cash-receipts"] }),
  async (c) => {
    const parsed = v.safeParse(SearchCashReceiptsQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    const csv = await getService(c).exportCsv(parsed.output);
    return c.body(csv, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="cash_receipts_export_${todayJst()}.csv"`,
    });
  },
);

cashReceiptsRouter.get(
  "/:id",
  describeApiRoute({
    summary: "単体入金の詳細",
    tags: ["sales-cash-receipts"],
    responseSchema: cashReceiptRecordSchema,
    responses: { 200: { description: "入金" }, 404: { description: "存在しない" } },
  }),
  async (c) => c.json(await getService(c).getById(c.req.param("id"))),
);

cashReceiptsRouter.post(
  "/register",
  describeApiRoute({
    permission: permission.create,
    summary: "単体入金の登録",
    tags: ["sales-cash-receipts"],
    json: RegisterCashReceiptSchema,
    responseSchema: registerCashReceiptResponseSchema,
    responses: { 200: { description: "登録成功({success, id})" }, 400: { description: "入力不正" } },
  }),
  async (c) => {
    const parsed = v.safeParse(RegisterCashReceiptSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).register(parsed.output));
  },
);

cashReceiptsRouter.post(
  "/:id/link",
  describeApiRoute({
    responseSchema: cashReceiptLinkResponseSchema,
    permission: permission.update,
    summary: "単体入金を請求へ紐づけて消込する",
    tags: ["sales-cash-receipts"],
    json: LinkCashReceiptSchema,
    responses: {
      200: { description: "消込結果(reconciledAmount / reconciliationStatus)" },
      400: { description: "取引先不一致・紐づけ済み等" },
      404: { description: "入金または請求が存在しない" },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(LinkCashReceiptSchema, await c.req.json().catch(() => null));
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).link(c.req.param("id"), parsed.output));
  },
);

// REQ-030 手順2: 単体入金の紐づけの解除(承認機能が有効なら、紐づけで作った入金の取消の承認を申請)
cashReceiptsRouter.post(
  "/:id/unlink",
  describeApiRoute({
    responseSchema: billingPaymentReceiptCancelResponseSchema,
    permission: permission.delete,
    summary: "単体入金の紐づけの解除",
    tags: ["sales-cash-receipts"],
    responses: {
      200: { description: "解除成功(承認機能が有効な時は取消の承認を申請)" },
      400: { description: "紐づけていない・承認申請中・取消申請中の入金" },
      404: { description: "存在しない" },
    },
  }),
  async (c) => c.json(await getService(c).unlink(c.req.param("id"))),
);

cashReceiptsRouter.delete(
  "/:id",
  describeApiRoute({
    permission: permission.delete,
    summary: "未紐づけの単体入金を削除",
    tags: ["sales-cash-receipts"],
    responseSchema: deleteCashReceiptResponseSchema,
    responses: { 200: { description: "削除成功" }, 400: { description: "紐づけ済みは削除不可" }, 404: { description: "存在しない" } },
  }),
  async (c) => c.json(await getService(c).remove(c.req.param("id"))),
);

export { cashReceiptsRouter };
