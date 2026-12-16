import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { SalesInvoiceRepository } from "./sales-invoice.repository";
import { SalesInvoiceService } from "./sales-invoice.service";
import { createRequestScope } from "../../../platform/http/request-scope";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { registerBrowserPdfRoutes } from "../../../platform/report-templates/browser-pdf-routes";
import { parsePaginationParams } from "../../../platform/http/pagination";
import { describeApiRoute, describeBulkSelectRoute, describeListRoute, describeCsvDownloadRoute } from "../../../platform/openapi/describe-route";
import {
  SearchSalesInvoicesQuerySchema,
  SalesInvoicePayloadSchema,
  RequestDownloadOtpSchema,
  VerifyDownloadOtpSchema,
  BulkSendEmailSchema,
  SingleSendEmailSchema,
  salesInvoiceListResponseSchema,
  salesInvoiceDetailSchema,
} from "./sales-invoice.schema";
import { getWithFallback } from "../../../platform/r2/bucket-with-fallback";
import { todayJst } from "shared/date/jst-date";
import type { AppContext } from "../../../platform/http/app-context";



import { successMessageResponseSchema, successIdMessageResponseSchema } from "shared/validation/success-message";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";
import { salesInvoiceOrderProgressResponseSchema } from "shared/sales/invoices";
const salesInvoicesRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(sales_invoices)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("sales_invoices");

salesInvoicesRouter.use("*", async (c, next) => {
  const repo = new SalesInvoiceRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  c.set("salesInvoiceService", new SalesInvoiceService(repo, scope));
  await next();
});

salesInvoicesRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext): SalesInvoiceService => c.get("salesInvoiceService");

// ==========================================
// 1. 検索機能付き一覧取得
// ==========================================
salesInvoicesRouter.get(
  "/",
  describeListRoute({
    summary: "売上一覧検索",
    tags: ["sales-invoices"],
    query: SearchSalesInvoicesQuerySchema,
    itemDescription: "売上(添付ファイル込み)",
    responseSchema: salesInvoiceListResponseSchema,
  }),
  async (c) => {
    const queryParams = c.req.query();
    const parsed = v.safeParse(SearchSalesInvoicesQuerySchema, queryParams);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const rawQuery = c.req.query();
    const sort = { sortBy: parsed.output.sortBy, sortOrder: parsed.output.sortOrder };
    if (rawQuery.page === undefined && rawQuery.limit === undefined) {
      const result = await getService(c).searchInvoices(parsed.output, sort);
      return c.json(result);
    }
    const paginationParams = parsePaginationParams(rawQuery);
    const result = await getService(c).searchInvoicesPage(parsed.output, paginationParams, sort);
    return c.json(result);
  },
);

// ==========================================
// PERF-12: 条件に合う全件(一括選択用)。上限を超えたら 400
// ==========================================
salesInvoicesRouter.get(
  "/select-all",
  describeBulkSelectRoute({
    summary: "売上の全件取得(一括選択用)",
    tags: ["sales-invoices"],
    query: SearchSalesInvoicesQuerySchema,
    itemDescription: "売上(添付ファイル込み)",
  }),
  async (c) => {
    const parsed = v.safeParse(SearchSalesInvoicesQuerySchema, c.req.query());
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const result = await getService(c).searchInvoicesAll(parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 2. CSVエクスポート
// ==========================================
salesInvoicesRouter.get(
  "/csv-download",
  // PERF-14: 一覧と同じ検索条件を OpenAPI に載せる
  describeCsvDownloadRoute({ summary: "売上CSVダウンロード", tags: ["sales-invoices"], query: SearchSalesInvoicesQuerySchema }),
  async (c) => {
    // PERF-14: 一覧と同じ検索条件(page/limit/sort は無視される)。条件が無ければ全件
    const parsed = v.safeParse(SearchSalesInvoicesQuerySchema, c.req.query());
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const csvContent = await getService(c).exportCsv(parsed.output);
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="sales_invoices_export_${todayJst()}.csv"`,
    });
  },
);

// ==========================================
// 3. CSVインポート
// ==========================================
salesInvoicesRouter.post(
  "/bulk-register",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.create,
    summary: "売上CSVインポート",
    tags: ["sales-invoices"],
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
// 受注から選択(ピッカー)用: 受注明細ごとの残数量取得
// ==========================================
salesInvoicesRouter.get(
  "/order-progress/:salesOrderId",
  describeApiRoute({
    summary: "受注明細ごとの売上残数量取得(受注から選択ピッカー用)",
    tags: ["sales-invoices"],
    responseSchema: salesInvoiceOrderProgressResponseSchema,
    responses: {
      200: { description: "受注明細ごとの残数量一覧" },
      404: { description: "対象の受注が見つからない" },
    },
  }),
  async (c) => {
    const salesOrderId = c.req.param("salesOrderId");
    const result = await getService(c).getOrderInvoiceProgress(salesOrderId);
    return c.json(result);
  },
);

// ==========================================
// 4. 個別詳細取得
// ==========================================
salesInvoicesRouter.get(
  "/:id",
  describeApiRoute({
    summary: "売上個別詳細取得",
    tags: ["sales-invoices"],
    responseSchema: salesInvoiceDetailSchema,
    responses: {
      200: { description: "売上詳細" },
      404: { description: "対象の売上が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const detail = await getService(c).getInvoiceDetail(id);
    if (!detail) {
      return c.json({ success: false, message: "対象の売上が見つかりません" }, 404);
    }
    return c.json(detail);
  },
);

// ==========================================
// 5. 新規登録
// ==========================================
salesInvoicesRouter.post(
  "/register",
  describeApiRoute({
    responseSchema: successIdMessageResponseSchema,
    permission: permission.create,
    summary: "売上新規登録",
    tags: ["sales-invoices"],
    responses: {
      200: { description: "登録成功" },
      400: { description: "invoiceData未送信、JSON不正、またはバリデーションエラー" },
    },
  }),
  async (c) => {
    const formData = await c.req.formData();
    const dataStr = formData.get("invoiceData") as string;
    if (!dataStr) {
      return c.json({ success: false, message: "売上データ(invoiceData)が送信されていません" }, 400);
    }

    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(dataStr);
    } catch {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(SalesInvoicePayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).createInvoice(formData, parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 6. 修正
// ==========================================
salesInvoicesRouter.put(
  "/:id",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "売上修正",
    tags: ["sales-invoices"],
    responses: {
      200: { description: "更新成功" },
      400: { description: "修正データ未送信、JSON不正、またはバリデーションエラー" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const formData = await c.req.formData();
    const dataStr = formData.get("invoiceData") as string;
    if (!dataStr) {
      return c.json({ success: false, message: "修正データが見つかりません" }, 400);
    }

    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(dataStr);
    } catch {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(SalesInvoicePayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).updateInvoice(id, formData, parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 7. 削除
// ==========================================
salesInvoicesRouter.delete(
  "/:id",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.delete,
    summary: "売上削除",
    tags: ["sales-invoices"],
    responses: { 200: { description: "削除成功" } },
  }),
  async (c) => {
    const id = c.req.param("id");
    const result = await getService(c).deleteInvoice(id);
    return c.json(result);
  },
);

// ==========================================
// 8. 承認申請提出
// ==========================================
salesInvoicesRouter.post(
  "/:id/submit-for-approval",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "売上の承認申請",
    tags: ["sales-invoices"],
    responses: {
      200: { description: "申請成功(または承認機能OFF時は直接確定)" },
      400: { description: "下書き状態でない、または承認フロー未定義等" },
      404: { description: "対象の売上が見つからない" },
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
// 9. 削除申請
// ==========================================
salesInvoicesRouter.post(
  "/:id/request-deletion",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.delete,
    summary: "売上の削除申請(または未申請DRAFTの直接削除)",
    tags: ["sales-invoices"],
    responses: {
      200: { description: "削除成功、または削除申請の申請成功" },
      400: { description: "承認処理中等、削除申請できない状態" },
      404: { description: "対象の売上が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const result = await getService(c).requestInvoiceDeletion(id);
    return c.json(result);
  },
);

// ==========================================
// 10. PDF生成
// ==========================================

// PERF-07 B-3・B-4: ブラウザで PDF を作るためのデータ(GET /:id/pdf-source)と、ブラウザが作った PDF の受け取り(POST /:id/pdf)
registerBrowserPdfRoutes(salesInvoicesRouter, {
  tag: "sales-invoices",
  label: "売上計上書",
  resource: "sales_invoices",
  build: (c, id, withLayout) => getService(c).buildPdfSource(id, withLayout),
  store: (c, id, pdf, built, uploadedBy) => getService(c).storePdf(id, pdf, built, uploadedBy),
});

// ==========================================
// 添付ファイルのストリーミング配信・ダウンロード
// ==========================================
salesInvoicesRouter.get(
  "/download/:id/:attachmentId",
  describeApiRoute({
    summary: "売上添付ファイル配信・ダウンロード",
    tags: ["sales-invoices"],
    responses: {
      200: { description: "ファイル本体" },
      404: { description: "R2上に実体ファイルが存在しない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const attachmentId = c.req.param("attachmentId");

    const { attachment } = await getService(c).getDownloadStream(id, attachmentId);

    const fileObject = await getWithFallback({ primary: c.env.SALES_INVOICES_BUCKET, legacy: c.env.QUATES_BUCKET }, attachment.attachmentR2Path!);
    if (!fileObject) {
      return c.json({ success: false, message: "R2ストレージ上に実体ファイルが存在しません" }, 404);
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
// K-4-1: OTPダウンロード(外部公開エンドポイント。API_KEYチェック対象外、
// src/index.tsの許可リストに本ルートのパスパターンを明示的に追加している)
// ==========================================
salesInvoicesRouter.post(
  "/download-request/:id/:attachmentId",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    summary: "売上関連書類ダウンロード用OTPの発行(外部公開)",
    tags: ["sales-invoices"],
    json: RequestDownloadOtpSchema,
    responses: {
      200: { description: "OTP送信要求を受け付けた(登録済みメールの場合のみ実際に送信)" },
      400: { description: "バリデーションエラー" },
      404: { description: "対象の売上・添付ファイルが存在しない" },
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
      const result = await getService(c).requestDownloadOtp(
        id,
        attachmentId,
        parsed.output.email,
      );
      return c.json(result);
    } catch (err) {
      return respondError(c, err);
    }
  },
);

salesInvoicesRouter.post(
  "/download-verify/:id/:attachmentId",
  describeApiRoute({
    summary: "売上関連書類ダウンロード用OTPの検証・ファイル配信(外部公開)",
    tags: ["sales-invoices"],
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

      const fileObject = await getWithFallback({ primary: c.env.SALES_INVOICES_BUCKET, legacy: c.env.QUATES_BUCKET }, attachment.attachmentR2Path!);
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
// K-4-1: 承認済売上関連書類の一括メール配信
// ==========================================
salesInvoicesRouter.post(
  "/bulk-send-email",
  describeApiRoute({
    responseSchema: bulkMailResponseSchema,
    permission: permission.update,
    summary: "承認済み売上関連書類の一括メール送信",
    tags: ["sales-invoices"],
    json: BulkSendEmailSchema,
    responses: {
      200: { description: "配信成功" },
      400: { description: "バリデーションエラー" },
      404: { description: "承認済みかつ有効な売上データが見つからない" },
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
// K-4-1: 個別売上関連書類の単独メール配信
// ==========================================
salesInvoicesRouter.post(
  "/:id/send-email",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "個別売上関連書類の個別メール送信",
    tags: ["sales-invoices"],
    json: SingleSendEmailSchema,
    responses: {
      200: { description: "配信成功" },
      400: { description: "送信先メールアドレスの入力内容に不備" },
      404: { description: "承認済みかつ有効な売上データが見つからない" },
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

export { salesInvoicesRouter };
