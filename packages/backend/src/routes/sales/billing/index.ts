import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { BillingRepository } from "./billing.repository";
import { BillingService } from "./billing.service";
import { createRequestScope } from "../../../platform/http/request-scope";
import { submitBillingForApproval } from "./billing-approval.service";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { registerBrowserPdfRoutes } from "../../../platform/report-templates/browser-pdf-routes";
import { parsePaginationParams } from "../../../platform/http/pagination";
import { describeApiRoute, describeBulkSelectRoute, describeListRoute, describeCsvDownloadRoute } from "../../../platform/openapi/describe-route";
import {
  SearchBillingQuerySchema,
  CreateBillingPayloadSchema,
  PaymentReceiptPayloadSchema,
  SingleSendEmailSchema,
  BulkSendEmailSchema,
  RequestDownloadOtpSchema,
  VerifyDownloadOtpSchema,
  billingListResponseSchema,
  billingDetailSchema,
} from "./billing.schema";
import { resolveDocumentFileName } from "../../../platform/documents/document-file-name";
import { getWithFallback } from "../../../platform/r2/bucket-with-fallback";
import { todayJst } from "shared/date/jst-date";
import type { AppContext } from "../../../platform/http/app-context";



import { successMessageResponseSchema, successIdMessageResponseSchema } from "shared/validation/success-message";
import { bulkMailResponseSchema } from "shared/validation/bulk-mail";
import { billingPaymentReceiptRecordResponseSchema, billingPaymentReceiptCancelResponseSchema } from "shared/sales/billing-mutation";
const billingRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(sales_billing)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("sales_billing");

billingRouter.use("*", async (c, next) => {
  const repo = new BillingRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  c.set("billingService", new BillingService(repo, scope));
  await next();
});

billingRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext): BillingService => c.get("billingService");

// ==========================================
// 1. 検索機能付き一覧取得
// ==========================================
billingRouter.get(
  "/",
  describeListRoute({
    summary: "請求一覧検索",
    tags: ["sales-billing"],
    query: SearchBillingQuerySchema,
    itemDescription: "請求",
    responseSchema: billingListResponseSchema,
  }),
  async (c) => {
    const queryParams = c.req.query();
    const parsed = v.safeParse(SearchBillingQuerySchema, queryParams);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const rawQuery = c.req.query();
    const sort = { sortBy: parsed.output.sortBy, sortOrder: parsed.output.sortOrder };
    if (rawQuery.page === undefined && rawQuery.limit === undefined) {
      const result = await getService(c).searchHeaders(parsed.output, sort);
      return c.json(result);
    }
    const paginationParams = parsePaginationParams(rawQuery);
    const result = await getService(c).searchHeadersPage(parsed.output, paginationParams, sort);
    return c.json(result);
  },
);

// ==========================================
// PERF-12: 条件に合う全件(一括選択用)。上限を超えたら 400
// ==========================================
billingRouter.get(
  "/select-all",
  describeBulkSelectRoute({
    summary: "請求の全件取得(一括選択用)",
    tags: ["sales-billing"],
    query: SearchBillingQuerySchema,
    itemDescription: "請求",
  }),
  async (c) => {
    const parsed = v.safeParse(SearchBillingQuerySchema, c.req.query());
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const result = await getService(c).searchHeadersAll(parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 2. CSVエクスポート(請求)
// ==========================================
billingRouter.get(
  "/csv-download",
  // PERF-14: 一覧と同じ検索条件を OpenAPI に載せる
  describeCsvDownloadRoute({ summary: "請求CSVダウンロード", tags: ["sales-billing"], query: SearchBillingQuerySchema }),
  async (c) => {
    // PERF-14: 一覧と同じ検索条件(page/limit/sort は無視される)。条件が無ければ全件
    const parsed = v.safeParse(SearchBillingQuerySchema, c.req.query());
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const csvContent = await getService(c).exportCsv(parsed.output);
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="billing_export_${todayJst()}.csv"`,
    });
  },
);

// ==========================================
// 3. CSVインポート(請求)
// ==========================================
billingRouter.post(
  "/bulk-register",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.create,
    summary: "請求CSVインポート",
    tags: ["sales-billing"],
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
// 4. CSVエクスポート/インポート(入金消込)
// ==========================================
billingRouter.get(
  "/payment-receipts/csv-download",
  describeCsvDownloadRoute({ summary: "入金消込CSVダウンロード", tags: ["sales-billing"] }),
  async (c) => {
    const csvContent = await getService(c).exportPaymentReceiptsCsv();
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="payment_receipts_export_${todayJst()}.csv"`,
    });
  },
);

billingRouter.post(
  "/payment-receipts/bulk-register",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.create,
    summary: "入金消込CSVインポート",
    tags: ["sales-billing"],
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
    const result = await getService(c).bulkImportPaymentReceiptsCsv(file);
    return c.json(result);
  },
);

// ==========================================
// 5. 個別詳細取得
// ==========================================
billingRouter.get(
  "/:id",
  describeApiRoute({
    summary: "請求個別詳細取得",
    tags: ["sales-billing"],
    responseSchema: billingDetailSchema,
    responses: {
      200: { description: "請求詳細(明細・入金消込履歴込み)" },
      404: { description: "対象の請求が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const detail = await getService(c).getBillingDetail(id);
    if (!detail) {
      return c.json({ success: false, message: "対象の請求が見つかりません" }, 404);
    }
    return c.json(detail);
  },
);

// ==========================================
// 6. 新規作成(対象の売上を束ねて請求を作成)
// ==========================================
billingRouter.post(
  "/register",
  describeApiRoute({
    responseSchema: successIdMessageResponseSchema,
    permission: permission.create,
    summary: "請求新規登録",
    tags: ["sales-billing"],
    json: CreateBillingPayloadSchema,
    responses: {
      200: { description: "作成成功" },
      400: { description: "バリデーションエラー(モード不整合、対象売上が承認済み/未請求でない等)" },
      404: { description: "対象の売上が見つからない" },
    },
  }),
  async (c) => {
    const jsonBody = await c.req.json().catch(() => null);
    if (!jsonBody) {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(CreateBillingPayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).createBilling(parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 追加要望: 請求削除
// ==========================================
billingRouter.delete(
  "/:id",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.delete,
    summary: "請求削除",
    tags: ["sales-billing"],
    responses: {
      200: { description: "削除成功" },
      400: { description: "入金消込が記録されているため削除できない" },
      404: { description: "対象の請求データが見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const result = await getService(c).deleteBilling(id);
    return c.json(result);
  },
);

// ==========================================
// REQ-017: 請求の承認申請(会社設定で請求の承認が ON の時だけ使える)
// ==========================================
billingRouter.post(
  "/:id/submit-for-approval",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "請求の承認申請",
    tags: ["sales-billing"],
    responses: {
      200: { description: "申請成功" },
      400: { description: "承認機能が OFF、下書き状態でない、または承認フロー未定義等" },
      404: { description: "対象の請求が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    const billingRepo = new BillingRepository(c.env.DB);
    const result = await submitBillingForApproval(
      createRequestScope(c, () => billingRepo.getFallbackOperatorId(c)),
      billingRepo,
      id,
      body?.applicantDepartmentSurrogateId || null,
    );
    return c.json(result);
  },
);

// ==========================================
// 7. 入金消込記録
// ==========================================
billingRouter.post(
  "/:id/payment-receipts",
  describeApiRoute({
    responseSchema: billingPaymentReceiptRecordResponseSchema,
    permission: permission.create,
    summary: "入金消込記録",
    tags: ["sales-billing"],
    json: PaymentReceiptPayloadSchema,
    responses: {
      200: { description: "記録成功" },
      404: { description: "対象の請求が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const jsonBody = await c.req.json().catch(() => null);
    if (!jsonBody) {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(PaymentReceiptPayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).recordPaymentReceipt(id, parsed.output);
    return c.json(result);
  },
);

// REQ-030 手順2: 入金消込の取消(承認機能が有効なら取消の承認の申請)
billingRouter.delete(
  "/:id/payment-receipts/:receiptId",
  describeApiRoute({
    responseSchema: billingPaymentReceiptCancelResponseSchema,
    permission: permission.delete,
    summary: "入金消込の取消",
    tags: ["sales-billing"],
    responses: {
      200: { description: "取消成功(承認機能が有効な時は取消の承認を申請)" },
      400: { description: "承認申請中・取消申請中・仕訳済み・単体入金から作った入金は取り消せない" },
      404: { description: "対象の請求・入金が見つからない" },
    },
  }),
  async (c) => c.json(await getService(c).cancelPaymentReceipt(c.req.param("id"), c.req.param("receiptId"))),
);

// ==========================================
// 8. 請求書PDF発行
// ==========================================

// PERF-07 B-3・B-4: ブラウザで PDF を作るためのデータ(GET /:id/pdf-source)と、ブラウザが作った PDF の受け取り(POST /:id/pdf)
registerBrowserPdfRoutes(billingRouter, {
  tag: "sales-billing",
  label: "請求書",
  resource: "sales_billing",
  build: (c, id, withLayout) => getService(c).buildPdfSource(id, withLayout),
  store: (c, id, pdf, built, uploadedBy) => getService(c).storePdf(id, pdf, built, uploadedBy),
});

// ==========================================
// K-4-4: 請求書の再発行(保存済みPDFの再ダウンロード・再送付)
// ==========================================
billingRouter.get(
  "/:id/download-pdf",
  describeApiRoute({
    summary: "請求書PDFの再ダウンロード(初回発行時に保存されたPDFをそのまま返す)",
    tags: ["sales-billing"],
    responses: {
      200: { description: "ファイル本体" },
      404: { description: "対象データがない、または未発行" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const { header } = await getService(c).getDownloadStream(id);

    const fileObject = await getWithFallback({ primary: c.env.BILLING_BUCKET, legacy: c.env.QUATES_BUCKET }, header.invoicePdfR2Path!);
    if (!fileObject) {
      return c.json({ success: false, message: "R2ストレージ上に実体ファイルが存在しません" }, 404);
    }

    const headers = {
      "Content-Type": fileObject.httpMetadata?.contentType || "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(await resolveDocumentFileName(c.env.DB, "billing_invoice", id))}`,
    };
    return c.body(fileObject.body, 200, headers);
  },
);

billingRouter.post(
  "/:id/send-email",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "請求書の送信・再送付(PDF未発行の場合は送信時に自動生成する)",
    tags: ["sales-billing"],
    json: SingleSendEmailSchema,
    responses: {
      200: { description: "配信成功" },
      400: { description: "送信先メールアドレスの入力内容に不備" },
      404: { description: "対象の請求データが見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json();
    const parsed = v.safeParse(SingleSendEmailSchema, body);

    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).sendEmail(id, parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 追加要望: 一覧からの一括メール送信(PDF未発行の請求は送信時に自動生成する)
// ==========================================
billingRouter.post(
  "/bulk-send-email",
  describeApiRoute({
    responseSchema: bulkMailResponseSchema,
    permission: permission.update,
    summary: "請求書の一括メール送信",
    tags: ["sales-billing"],
    json: BulkSendEmailSchema,
    responses: {
      200: { description: "配信成功" },
      400: { description: "バリデーションエラー" },
      404: { description: "対象の請求データが見つからない" },
    },
  }),
  async (c) => {
    const body = await c.req.json();
    const parsed = v.safeParse(BulkSendEmailSchema, body);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).sendBulkEmail(parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 追加要望: OTPダウンロード(外部公開エンドポイント。API_KEYチェック対象外、
// src/index.tsの許可リストに本ルートのパスパターンを明示的に追加している)
// ==========================================
billingRouter.post(
  "/download-request/:id",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    summary: "請求書PDFダウンロード用OTPの発行(外部公開)",
    tags: ["sales-billing"],
    json: RequestDownloadOtpSchema,
    responses: {
      200: { description: "OTP送信要求を受け付けた(登録済みメールの場合のみ実際に送信)" },
      400: { description: "バリデーションエラー" },
      404: { description: "対象の請求データが存在しない、または請求書PDF未発行" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json();
    const parsed = v.safeParse(RequestDownloadOtpSchema, body);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    try {
      const result = await getService(c).requestDownloadOtp(id, parsed.output.email);
      return c.json(result);
    } catch (err) {
      return respondError(c, err);
    }
  },
);

billingRouter.post(
  "/download-verify/:id",
  describeApiRoute({
    summary: "請求書PDFダウンロード用OTPの検証・ファイル配信(外部公開)",
    tags: ["sales-billing"],
    json: VerifyDownloadOtpSchema,
    responses: {
      200: { description: "ファイル本体" },
      400: { description: "OTPが不正・期限切れ・試行回数超過" },
      404: { description: "対象ファイルが存在しない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json();
    const parsed = v.safeParse(VerifyDownloadOtpSchema, body);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    try {
      const { header } = await getService(c).verifyDownloadOtp(
        id,
        parsed.output.email,
        parsed.output.otp,
      );

      const fileObject = await getWithFallback({ primary: c.env.BILLING_BUCKET, legacy: c.env.QUATES_BUCKET }, header.invoicePdfR2Path!);
      if (!fileObject) {
        return c.json(
          { success: false, message: "R2ストレージ上に実体ファイルが存在しません" },
          404,
        );
      }

      const encodedFileName = encodeURIComponent(await resolveDocumentFileName(c.env.DB, "billing_invoice", id));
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

export { billingRouter };
