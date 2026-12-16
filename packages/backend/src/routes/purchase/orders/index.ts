import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { PurchaseOrderRepository } from "./purchase-order.repository";
import { PurchaseOrderService } from "./purchase-order.service";
import { PaymentService } from "../payment/payment.service";
import { PaymentRepository } from "../payment/payment.repository";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { registerBrowserPdfRoutes } from "../../../platform/report-templates/browser-pdf-routes";
import { parsePaginationParams } from "../../../platform/http/pagination";
import {
  describeApiRoute,
  describeListRoute,
  describeBulkSelectRoute,
  describeCsvDownloadRoute,
} from "../../../platform/openapi/describe-route";
import {
  SearchOrdersQuerySchema,
  PurchaseOrderPayloadSchema,
  BulkSendEmailSchema,
  SingleSendEmailSchema,
  RequestDownloadOtpSchema,
  VerifyDownloadOtpSchema,
  UpdateDeliveryDatesSchema,
  DirectShipmentCompletionSchema,
  purchaseOrderListResponseSchema,
  purchaseOrderDetailSchema,
  registerPurchaseOrderResponseSchema,
} from "./purchase-order.schema";
import { PurchaseOrderDirectShipmentService } from "./purchase-order-direct-shipment.service";
import { todayJst } from "shared/date/jst-date";
import type { AppContext } from "../../../platform/http/app-context";
import { createRequestScope } from "../../../platform/http/request-scope";



import { successMessageResponseSchema, successIdMessageResponseSchema } from "shared/validation/success-message";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";
import { purchaseOrderDirectShipmentResponseSchema, purchaseOrderReceiptProgressResponseSchema } from "shared/purchase/orders";
const purchaseOrdersRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(purchase_orders)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("purchase_orders");
const paymentPermission = screenPermissions("purchase_payment");

purchaseOrdersRouter.use("*", async (c, next) => {
  const repo = new PurchaseOrderRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  c.set("purchaseOrderService", new PurchaseOrderService(repo, c.env.DB, scope));
  await next();
});

purchaseOrdersRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext): PurchaseOrderService => c.get("purchaseOrderService");

// ==========================================
// 一覧検索
// ==========================================
purchaseOrdersRouter.get(
  "/",
  describeListRoute({
    summary: "発注一覧検索",
    tags: ["purchase-orders"],
    query: SearchOrdersQuerySchema,
    itemDescription: "発注(添付ファイル込み)",
    responseSchema: purchaseOrderListResponseSchema,
  }),
  async (c) => {
    const queryParams = c.req.query();
    const parsed = v.safeParse(SearchOrdersQuerySchema, queryParams);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const rawQuery = c.req.query();
    const sort = { sortBy: parsed.output.sortBy, sortOrder: parsed.output.sortOrder };
    if (rawQuery.page === undefined && rawQuery.limit === undefined) {
      const result = await getService(c).searchOrders(parsed.output, sort);
      return c.json(result);
    }
    const paginationParams = parsePaginationParams(rawQuery);
    const result = await getService(c).searchOrdersPage(parsed.output, paginationParams, sort);
    return c.json(result);
  },
);

// ==========================================
// PERF-12: 条件に合う全件(一括選択用)。上限を超えたら 400
// ==========================================
purchaseOrdersRouter.get(
  "/select-all",
  describeBulkSelectRoute({
    summary: "発注の全件取得(一括選択用)",
    tags: ["purchase-orders"],
    query: SearchOrdersQuerySchema,
    itemDescription: "発注(添付ファイル込み)",
  }),
  async (c) => {
    const parsed = v.safeParse(SearchOrdersQuerySchema, c.req.query());
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const result = await getService(c).searchOrdersAll(parsed.output);
    return c.json(result);
  },
);

// ==========================================
// CSVエクスポート
// ==========================================
purchaseOrdersRouter.get(
  "/csv-download",
  // PERF-14: 一覧と同じ検索条件を OpenAPI に載せる
  describeCsvDownloadRoute({ summary: "発注CSVダウンロード", tags: ["purchase-orders"], query: SearchOrdersQuerySchema }),
  async (c) => {
    // PERF-14: 一覧と同じ検索条件(page/limit/sort は無視される)。条件が無ければ全件
    const parsed = v.safeParse(SearchOrdersQuerySchema, c.req.query());
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const csvContent = await getService(c).exportCsv(parsed.output);
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="purchase_orders_export_${todayJst()}.csv"`,
    });
  },
);

// ==========================================
// CSVインポート
// ==========================================
purchaseOrdersRouter.post(
  "/bulk-register",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.create,
    summary: "発注CSVインポート",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "インポート成功" },
      400: { description: "CSVファイル未添付" },
    },
  }),
  async (c) => {
    const formData = await c.req.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return c.json({ success: false, message: "CSVファイルが添付されていません" }, 400);
    }

    const result = await getService(c).bulkImportCsv(file);
    return c.json(result);
  },
);

// ==========================================
// 個別詳細取得
// ==========================================
purchaseOrdersRouter.get(
  "/:id",
  describeApiRoute({
    summary: "発注個別詳細取得",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "発注詳細" },
      404: { description: "対象の発注が見つからない" },
    },
    responseSchema: purchaseOrderDetailSchema,
  }),
  async (c) => {
    const id = c.req.param("id");
    const detail = await getService(c).getOrderDetail(id);
    if (!detail) {
      return c.json({ success: false, message: "対象の発注が見つかりません" }, 404);
    }
    return c.json(detail);
  },
);

// ==========================================
// 新規登録
// ==========================================
purchaseOrdersRouter.post(
  "/register",
  describeApiRoute({
    permission: permission.create,
    summary: "発注新規登録",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "登録成功" },
      400: { description: "orderData未送信、JSON不正、またはバリデーションエラー" },
    },
    responseSchema: registerPurchaseOrderResponseSchema,
  }),
  async (c) => {
    const formData = await c.req.formData();
    const dataStr = formData.get("orderData") as string;
    if (!dataStr) {
      return c.json(
        { success: false, message: "発注データ(orderData)が送信されていません" },
        400,
      );
    }

    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(dataStr);
    } catch (e) {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(PurchaseOrderPayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).createOrder(formData, parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 修正
// ==========================================
purchaseOrdersRouter.put(
  "/:id",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "発注修正",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "更新成功" },
      400: { description: "修正データ未送信、JSON不正、またはバリデーションエラー" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const formData = await c.req.formData();
    const dataStr = formData.get("orderData") as string;
    if (!dataStr) {
      return c.json({ success: false, message: "修正データが見つかりません" }, 400);
    }

    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(dataStr);
    } catch {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(PurchaseOrderPayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).updateOrder(id, formData, parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 新規要望(2026-10-18): 明細の希望納期・回答納期のみ更新(承認済みでも変更申請不要)
// ==========================================
purchaseOrdersRouter.put(
  "/:id/delivery-dates",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "発注明細の希望納期・回答納期の更新(受注納期への反映指定可)",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "更新成功" },
      400: { description: "バリデーションエラー、承認処理中、または発注に存在しない明細" },
      404: { description: "対象の発注が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const parsed = v.safeParse(UpdateDeliveryDatesSchema, body);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const result = await getService(c).updateDeliveryDates(id, parsed.output);
    return c.json(result);
  },
);

// ==========================================
// REQ-005 第2段階: 直送完了(直送用の倉庫への入庫と、得意先への出庫を同時に確定。承認機能が有効なら入出庫の承認を申請)
// ==========================================
purchaseOrdersRouter.post(
  "/:id/direct-shipment-completion",
  describeApiRoute({
    responseSchema: purchaseOrderDirectShipmentResponseSchema,
    permission: permission.update,
    summary: "直送の発注の直送完了(入庫・出庫の同時確定、または承認申請)",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "確定または承認申請の成功" },
      400: { description: "バリデーションエラー、直送の発注ではない、確定前、残数量の超過、承認待ちの直送完了がある" },
      404: { description: "発注・受注・品目が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const parsed = v.safeParse(DirectShipmentCompletionSchema, body);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const shipmentRepo = new PurchaseOrderRepository(c.env.DB);
    const shipmentScope = createRequestScope(c, () => shipmentRepo.getFallbackOperatorId(c));
    const result = await new PurchaseOrderDirectShipmentService(shipmentScope).completeDirectShipment(id, parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 削除
// ==========================================
purchaseOrdersRouter.delete(
  "/:id",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.delete,
    summary: "発注削除",
    tags: ["purchase-orders"],
    responses: { 200: { description: "削除成功" } },
  }),
  async (c) => {
    const id = c.req.param("id");
    const result = await getService(c).deleteOrder(id);
    return c.json(result);
  },
);

// ==========================================
// 承認申請提出
// ==========================================
// REQ-030 手順6: 前払の発注から前払の支払を作る(支払を作るため、支払管理の登録の権限で確かめる)
purchaseOrdersRouter.post(
  "/:id/advance-payment",
  describeApiRoute({
    responseSchema: successIdMessageResponseSchema,
    permission: paymentPermission.create,
    summary: "前払の発注から前払の支払を作成",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "作成成功(id は作った支払の番号)" },
      400: { description: "前払の発注でない、承認済みでない、または既に前払の支払がある" },
      404: { description: "対象の発注が見つからない" },
    },
  }),
  async (c) => {
    const paymentRepo = new PaymentRepository(c.env.DB);
    const service = new PaymentService(paymentRepo, createRequestScope(c, () => paymentRepo.getFallbackOperatorId(c)));
    return c.json(await service.createAdvancePayment(c.req.param("id")));
  },
);

purchaseOrdersRouter.post(
  "/:id/submit-for-approval",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "発注の承認申請",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "申請成功(または承認機能OFF時は直接確定)" },
      400: { description: "下書き状態でない、または承認フロー未定義等" },
      404: { description: "対象の発注が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    const result = await getService(c).submitForApproval(
      id,
      body?.applicantDepartmentSurrogateId || null,
    );
    return c.json(result);
  },
);

// ==========================================
// 削除申請(または未申請DRAFTの直接削除)
// ==========================================
purchaseOrdersRouter.post(
  "/:id/request-deletion",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.delete,
    summary: "発注の削除申請(または未申請DRAFTの直接削除)",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "削除成功、または削除申請の申請成功" },
      400: { description: "承認処理中等、削除申請できない状態" },
      404: { description: "対象の発注が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const result = await getService(c).requestOrderDeletion(id);
    return c.json(result);
  },
);

// ==========================================
// 発注→入荷の消込連携: 明細ごとの入荷進捗(発注数量/入荷済/残数量)
// ==========================================
purchaseOrdersRouter.get(
  "/:id/receipt-progress",
  describeApiRoute({
    summary: "発注明細ごとの入荷進捗取得",
    tags: ["purchase-orders"],
    responseSchema: purchaseOrderReceiptProgressResponseSchema,
    responses: {
      200: { description: "進捗一覧", schema: purchaseOrderReceiptProgressResponseSchema },
      404: { description: "対象の発注が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    try {
      const result = await getService(c).getReceiptProgress(id);
      return c.json(result);
    } catch (err) {
      return respondError(c, err);
    }
  },
);

// ==========================================
// PDF生成
// ==========================================

// PERF-07 B-3・B-4: ブラウザで PDF を作るためのデータ(GET /:id/pdf-source)と、ブラウザが作った PDF の受け取り(POST /:id/pdf)
registerBrowserPdfRoutes(purchaseOrdersRouter, {
  tag: "purchase-orders",
  label: "発注書",
  resource: "purchase_orders",
  build: (c, id, withLayout) => getService(c).buildPdfSource(id, withLayout),
  store: (c, id, pdf, built, uploadedBy) => getService(c).storePdf(id, pdf, built, uploadedBy),
});

// ==========================================
// 添付ファイルのストリーミング配信・ダウンロード(社内向け、OTP認証なし)
// ==========================================
purchaseOrdersRouter.get(
  "/download/:id/:attachmentId",
  describeApiRoute({
    summary: "発注添付ファイル配信・ダウンロード",
    tags: ["purchase-orders"],
    responses: {
      200: { description: "ファイル本体" },
      404: { description: "R2上に実体ファイルが存在しない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const attachmentId = c.req.param("attachmentId");

    const { attachment } = await getService(c).getDownloadStream(id, attachmentId);

    const fileObject = await c.env.PURCHASE_ORDERS_BUCKET.get(attachment.attachmentR2Path!);
    if (!fileObject) {
      return c.json(
        { success: false, message: "R2ストレージ上に実体ファイルが存在しません" },
        404,
      );
    }

    const encodedFileName = encodeURIComponent(attachment.fileName);
    const headers = {
      "Content-Type": fileObject.httpMetadata?.contentType || "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodedFileName}`,
    };

    return c.body(fileObject.body, 200, headers);
  },
);

// ==========================================
// OTPダウンロード(外部公開エンドポイント。API_KEYチェック対象外、
// index.tsの許可リストに本ルートのパスパターンを明示的に追加済み)
// ==========================================
purchaseOrdersRouter.post(
  "/download-request/:id/:attachmentId",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    summary: "発注書ダウンロード用OTPの発行(外部公開)",
    tags: ["purchase-orders"],
    json: RequestDownloadOtpSchema,
    responses: {
      200: { description: "OTP送信要求を受け付けた(登録済みメールの場合のみ実際に送信)" },
      400: { description: "バリデーションエラー" },
      404: { description: "対象の発注・添付ファイルが存在しない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const attachmentId = c.req.param("attachmentId");
    const body = await c.req.json();
    const parsed = v.safeParse(RequestDownloadOtpSchema, body);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    try {
      const result = await getService(c).requestDownloadOtp(id, attachmentId, parsed.output.email);
      return c.json(result);
    } catch (err) {
      return respondError(c, err);
    }
  },
);

purchaseOrdersRouter.post(
  "/download-verify/:id/:attachmentId",
  describeApiRoute({
    summary: "発注書ダウンロード用OTPの検証・ファイル配信(外部公開)",
    tags: ["purchase-orders"],
    json: VerifyDownloadOtpSchema,
    responses: {
      200: { description: "ファイル本体" },
      400: { description: "OTPが不正・期限切れ・試行回数超過" },
      404: { description: "対象ファイルが存在しない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const attachmentId = c.req.param("attachmentId");
    const body = await c.req.json();
    const parsed = v.safeParse(VerifyDownloadOtpSchema, body);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    try {
      const { attachment } = await getService(c).verifyDownloadOtp(
        id,
        attachmentId,
        parsed.output.email,
        parsed.output.otp,
      );

      const fileObject = await c.env.PURCHASE_ORDERS_BUCKET.get(attachment.attachmentR2Path!);
      if (!fileObject) {
        return c.json(
          { success: false, message: "R2ストレージ上に実体ファイルが存在しません" },
          404,
        );
      }

      const encodedFileName = encodeURIComponent(attachment.fileName);
      const headers = {
        "Content-Type": fileObject.httpMetadata?.contentType || "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodedFileName}`,
      };
      return c.body(fileObject.body, 200, headers);
    } catch (err) {
      return respondError(c, err);
    }
  },
);

// ==========================================
// 承認済発注書の一括メール配信
// ==========================================
purchaseOrdersRouter.post(
  "/bulk-send-email",
  describeApiRoute({
    responseSchema: bulkMailResponseSchema,
    permission: permission.update,
    summary: "承認済み発注書の一括メール送信",
    tags: ["purchase-orders"],
    json: BulkSendEmailSchema,
    responses: {
      200: { description: "配信成功" },
      400: { description: "バリデーションエラー" },
      404: { description: "承認済みかつ有効な発注データが見つからない" },
    },
  }),
  async (c) => {
    const body = await c.req.json();
    const parsed = v.safeParse(BulkSendEmailSchema, body);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    try {
      const result = await getService(c).bulkSendEmail(parsed.output);
      return c.json(result);
    } catch (err) {
      return respondError(c, err);
    }
  },
);

// ==========================================
// 個別発注書の単独メール配信
// ==========================================
purchaseOrdersRouter.post(
  "/:id/send-email",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "個別発注書の個別メール送信",
    tags: ["purchase-orders"],
    json: SingleSendEmailSchema,
    responses: {
      200: { description: "配信成功" },
      400: { description: "送信先メールアドレスの入力内容に不備" },
      404: { description: "承認済みかつ有効な発注データが見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json();
    const parsed = v.safeParse(SingleSendEmailSchema, body);

    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    try {
      const result = await getService(c).singleSendEmail(id, parsed.output);
      return c.json(result);
    } catch (err) {
      return respondError(c, err);
    }
  },
);

export { purchaseOrdersRouter };
