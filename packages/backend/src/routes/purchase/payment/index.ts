import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { PaymentRepository } from "./payment.repository";
import { PaymentService } from "./payment.service";
import { submitPaymentForApproval } from "./payment-approval.service";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { parsePaginationParams } from "../../../platform/http/pagination";
import { describeApiRoute, describeBulkSelectRoute, describeListRoute, describeCsvDownloadRoute, describeMutationRoute } from "../../../platform/openapi/describe-route";
import {
  SearchPaymentQuerySchema,
  CreatePaymentPayloadSchema,
  PaymentDisbursementPayloadSchema,
  ExportFirmBankingPayloadSchema,
  paymentListResponseSchema,
  paymentDetailResponseSchema,
} from "./payment.schema";
import { todayJst } from "shared/date/jst-date";
import type { AppContext } from "../../../platform/http/app-context";
import { createRequestScope } from "../../../platform/http/request-scope";



import { successMessageResponseSchema } from "shared/validation/success-message";
import { firmBankingPreviewResponseSchema, paymentCreateResponseSchema, paymentDisbursementRecordResponseSchema, paymentDisbursementCancelResponseSchema } from "shared/purchase/payment-mutation";
import { candidateItemReceiptsResponseSchema, candidateRecognitionsResponseSchema } from "shared/purchase/payment";
const paymentRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(purchase_payment)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("purchase_payment");

paymentRouter.use("*", async (c, next) => {
  const repo = new PaymentRepository(c.env.DB);
  c.set("paymentService", new PaymentService(repo, createRequestScope(c, () => repo.getFallbackOperatorId(c))));
  await next();
});

paymentRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext): PaymentService => c.get("paymentService");

// ==========================================
// 1. 検索機能付き一覧取得
// ==========================================
paymentRouter.get(
  "/",
  describeListRoute({
    summary: "支払一覧検索",
    tags: ["purchase-payment"],
    query: SearchPaymentQuerySchema,
    responseSchema: paymentListResponseSchema,
    itemDescription: "支払",
  }),
  async (c) => {
    const queryParams = c.req.query();
    const parsed = v.safeParse(SearchPaymentQuerySchema, queryParams);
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
paymentRouter.get(
  "/select-all",
  describeBulkSelectRoute({
    summary: "支払の全件取得(一括選択用)",
    tags: ["purchase-payment"],
    query: SearchPaymentQuerySchema,
    itemDescription: "支払",
  }),
  async (c) => {
    const parsed = v.safeParse(SearchPaymentQuerySchema, c.req.query());
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const result = await getService(c).searchHeadersAll(parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 2. CSVエクスポート(支払)
// ==========================================
paymentRouter.get(
  "/csv-download",
  // PERF-14: 一覧と同じ検索条件を OpenAPI に載せる
  describeCsvDownloadRoute({ summary: "支払CSVダウンロード", tags: ["purchase-payment"], query: SearchPaymentQuerySchema }),
  async (c) => {
    // PERF-14: 一覧と同じ検索条件(page/limit/sort は無視される)。条件が無ければ全件
    const parsed = v.safeParse(SearchPaymentQuerySchema, c.req.query());
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const csvContent = await getService(c).exportCsv(parsed.output);
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="payment_export_${todayJst()}.csv"`,
    });
  },
);

// ==========================================
// 3. CSVインポート(支払)
// ==========================================
paymentRouter.post(
  "/bulk-register",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.create,
    summary: "支払CSVインポート",
    tags: ["purchase-payment"],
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
// 4. CSVエクスポート/インポート(支払消込)
// ==========================================
paymentRouter.get(
  "/disbursements/csv-download",
  describeCsvDownloadRoute({ summary: "支払消込CSVダウンロード", tags: ["purchase-payment"] }),
  async (c) => {
    const csvContent = await getService(c).exportDisbursementsCsv();
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="payment_disbursements_export_${todayJst()}.csv"`,
    });
  },
);

paymentRouter.post(
  "/disbursements/bulk-register",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.create,
    summary: "支払消込CSVインポート",
    tags: ["purchase-payment"],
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
    const result = await getService(c).bulkImportDisbursementsCsv(file);
    return c.json(result);
  },
);

// ==========================================
// 5. K-5-1: 支払作成モーダル「検収から選択」タブ用の候補一覧
// ==========================================
paymentRouter.get(
  "/candidate-item-receipts",
  describeApiRoute({
    summary: "支払対象候補の検収記録一覧取得",
    tags: ["purchase-payment"],
    responseSchema: candidateItemReceiptsResponseSchema,
    responses: {
      200: { description: "承認済み・対象取引先・未使用の検収記録一覧(発注紐付き分は金額自動計算込み)", schema: candidateItemReceiptsResponseSchema },
    },
  }),
  async (c) => {
    const partnerId = c.req.query("partnerId") || "";
    const result = await getService(c).listCandidateItemReceipts(partnerId);
    return c.json(result);
  },
);

// ==========================================
// 5b. K-5-2: 支払作成モーダル「仕入から選択」タブ用の候補一覧(前払実績込み)
// ==========================================
paymentRouter.get(
  "/candidate-recognitions",
  describeApiRoute({
    summary: "支払対象候補の仕入計上一覧取得",
    tags: ["purchase-payment"],
    responseSchema: candidateRecognitionsResponseSchema,
    responses: {
      200: { description: "未払・承認済みの仕入計上一覧(前払済み発注に紐づく分はisAdvancePrepaid込み)", schema: candidateRecognitionsResponseSchema },
    },
  }),
  async (c) => {
    const partnerId = c.req.query("partnerId") || "";
    const result = await getService(c).listCandidateRecognitions(partnerId);
    return c.json(result);
  },
);

// ==========================================
// 5c. ファームバンキング: 振込データファイル作成前の確認(件数・金額・警告をJSONで返す)
// ==========================================
paymentRouter.post(
  "/firm-banking-preview",
  describeMutationRoute({
    successSchema: firmBankingPreviewResponseSchema,
    summary: "ファームバンキング振込データ作成前の確認(件数・合計金額・変換警告)",
    tags: ["purchase-payment"],
    json: ExportFirmBankingPayloadSchema,
    successDescription: "確認結果",
    errors: [
      { status: 400, description: "入力データ検証エラー、会社設定未整備、振込先口座未登録等" },
      { status: 404, description: "対象の支払の一部が見つからない" },
    ],
  }),
  async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    if (!rawBody) {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }
    const parsed = v.safeParse(ExportFirmBankingPayloadSchema, rawBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const result = await getService(c).previewFirmBankingFile(
      parsed.output.paymentHeaderIds,
      parsed.output.transferDate,
    );
    return c.json(result);
  },
);

// ==========================================
// 5d. ファームバンキング: 全銀「総合振込」フォーマットの振込データファイル作成
// ==========================================
paymentRouter.post(
  "/firm-banking-export",
  describeMutationRoute({
    summary: "ファームバンキング振込データファイル作成(全銀総合振込フォーマット)",
    tags: ["purchase-payment"],
    json: ExportFirmBankingPayloadSchema,
    successDescription: "ファイル本体(application/octet-stream)",
    errors: [
      { status: 400, description: "入力データ検証エラー、会社設定未整備、振込先口座未登録等" },
      { status: 404, description: "対象の支払の一部が見つからない" },
    ],
  }),
  async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    if (!rawBody) {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }
    const parsed = v.safeParse(ExportFirmBankingPayloadSchema, rawBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const result = await getService(c).exportFirmBankingFile(
      parsed.output.paymentHeaderIds,
      parsed.output.transferDate,
    );
    const dateStamp = parsed.output.transferDate.replace(/-/g, "");
    return c.body(result.bytes, 200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="furikomi_${dateStamp}.txt"`,
    });
  },
);

// ==========================================
// 6. 個別詳細取得
// ==========================================
paymentRouter.get(
  "/:id",
  describeApiRoute({
    summary: "支払個別詳細取得",
    tags: ["purchase-payment"],
    responseSchema: paymentDetailResponseSchema,
    responses: {
      200: { description: "支払詳細(明細・消込履歴込み)", schema: paymentDetailResponseSchema },
      404: { description: "対象の支払が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const detail = await getService(c).getPaymentDetail(id);
    if (!detail) {
      return c.json({ success: false, message: "対象の支払が見つかりません" }, 404);
    }
    return c.json(detail);
  },
);

// ==========================================
// 7. 新規作成(対象の仕入を束ねて支払を確定)
// ==========================================
paymentRouter.post(
  "/register",
  describeApiRoute({
    responseSchema: paymentCreateResponseSchema,
    permission: permission.create,
    summary: "支払新規登録(支払確定)",
    tags: ["purchase-payment"],
    json: CreatePaymentPayloadSchema,
    responses: {
      200: { description: "作成成功" },
      400: { description: "バリデーションエラー(モード不整合、対象仕入が承認済み/未払でない等)" },
      404: { description: "対象の仕入が見つからない" },
    },
  }),
  async (c) => {
    const jsonBody = await c.req.json().catch(() => null);
    if (!jsonBody) {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(CreatePaymentPayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).createPayment(parsed.output);
    return c.json(result);
  },
);

// ==========================================
// REQ-026: 支払の承認申請(会社設定で支払の承認が ON の時だけ使える)
// ==========================================
paymentRouter.post(
  "/:id/submit-for-approval",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "支払の承認申請",
    tags: ["purchase-payment"],
    responses: {
      200: { description: "申請成功" },
      400: { description: "承認機能が OFF、下書き状態でない、または承認フロー未定義等" },
      404: { description: "対象の支払が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    const paymentRepo = new PaymentRepository(c.env.DB);
    const result = await submitPaymentForApproval(
      createRequestScope(c, () => paymentRepo.getFallbackOperatorId(c)),
      paymentRepo,
      id,
      body?.applicantDepartmentSurrogateId || null,
    );
    return c.json(result);
  },
);

// ==========================================
// 8. 支払消込記録
// ==========================================
paymentRouter.post(
  "/:id/disbursements",
  describeApiRoute({
    responseSchema: paymentDisbursementRecordResponseSchema,
    permission: permission.create,
    summary: "支払消込記録",
    tags: ["purchase-payment"],
    json: PaymentDisbursementPayloadSchema,
    responses: {
      200: { description: "記録成功" },
      404: { description: "対象の支払が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const jsonBody = await c.req.json().catch(() => null);
    if (!jsonBody) {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(PaymentDisbursementPayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).recordDisbursement(id, parsed.output);
    return c.json(result);
  },
);

// REQ-030 手順2: 支払消込の取消(承認機能が有効なら取消の承認の申請)
paymentRouter.delete(
  "/:id/disbursements/:disbursementId",
  describeApiRoute({
    responseSchema: paymentDisbursementCancelResponseSchema,
    permission: permission.delete,
    summary: "支払消込の取消",
    tags: ["purchase-payment"],
    responses: {
      200: { description: "取消成功(承認機能が有効な時は取消の承認を申請)" },
      400: { description: "承認申請中・取消申請中・仕訳済みの支払消込は取り消せない" },
      404: { description: "対象の支払・支払消込が見つからない" },
    },
  }),
  async (c) => c.json(await getService(c).cancelDisbursement(c.req.param("id"), c.req.param("disbursementId"))),
);

// REQ-030 手順2: 支払の削除(下書きで、支払消込が無い支払だけ)
paymentRouter.delete(
  "/:id",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.delete,
    summary: "支払の削除",
    tags: ["purchase-payment"],
    responses: {
      200: { description: "削除成功" },
      400: { description: "下書きでない・支払消込がある支払は削除できない" },
      404: { description: "対象の支払が見つからない" },
    },
  }),
  async (c) => c.json(await getService(c).deletePayment(c.req.param("id"))),
);

export { paymentRouter };
