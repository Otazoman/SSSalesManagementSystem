import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { PurchaseRecognitionService } from "./purchase-recognition.service";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { registerBrowserPdfRoutes } from "../../../platform/report-templates/browser-pdf-routes";
import { parsePaginationParams } from "../../../platform/http/pagination";
import { describeApiRoute, describeListRoute, describeCsvDownloadRoute } from "../../../platform/openapi/describe-route";
import {
  SearchPurchaseRecognitionsQuerySchema,
  PurchaseRecognitionPayloadSchema,
  purchaseRecognitionListResponseSchema,
  purchaseRecognitionDetailResponseSchema,
  purchaseRecognitionMutationResponseSchema,
} from "./purchase-recognition.schema";
import { getWithFallback } from "../../../platform/r2/bucket-with-fallback";
import { todayJst } from "shared/date/jst-date";
import type { AppContext } from "../../../platform/http/app-context";
import { createRequestScope } from "../../../platform/http/request-scope";



import { successMessageResponseSchema } from "shared/validation/success-message";
import { orderRecognitionProgressResponseSchema } from "shared/purchase/recognitions";
const purchaseRecognitionsRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(purchase_receipts)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("purchase_receipts");

purchaseRecognitionsRouter.use("*", async (c, next) => {
  const repo = new PurchaseRecognitionRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  c.set("purchaseRecognitionService", new PurchaseRecognitionService(repo, scope));
  await next();
});

purchaseRecognitionsRouter.onError((err, c) => respondError(c, err));

const getService = (c: AppContext): PurchaseRecognitionService => c.get("purchaseRecognitionService");

// ==========================================
// 1. 検索機能付き一覧取得
// ==========================================
purchaseRecognitionsRouter.get(
  "/",
  describeListRoute({
    summary: "仕入一覧検索",
    tags: ["purchase-recognitions"],
    query: SearchPurchaseRecognitionsQuerySchema,
    responseSchema: purchaseRecognitionListResponseSchema,
    itemDescription: "仕入(添付ファイル込み)",
  }),
  async (c) => {
    const queryParams = c.req.query();
    const parsed = v.safeParse(SearchPurchaseRecognitionsQuerySchema, queryParams);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const rawQuery = c.req.query();
    const sort = { sortBy: parsed.output.sortBy, sortOrder: parsed.output.sortOrder };
    if (rawQuery.page === undefined && rawQuery.limit === undefined) {
      const result = await getService(c).searchRecognitions(parsed.output, sort);
      return c.json(result);
    }
    const paginationParams = parsePaginationParams(rawQuery);
    const result = await getService(c).searchRecognitionsPage(parsed.output, paginationParams, sort);
    return c.json(result);
  },
);

// ==========================================
// 2. CSVエクスポート
// ==========================================
purchaseRecognitionsRouter.get(
  "/csv-download",
  // PERF-14: 一覧と同じ検索条件を OpenAPI に載せる
  describeCsvDownloadRoute({ summary: "仕入CSVダウンロード", tags: ["purchase-recognitions"], query: SearchPurchaseRecognitionsQuerySchema }),
  async (c) => {
    // PERF-14: 一覧と同じ検索条件(page/limit/sort は無視される)。条件が無ければ全件
    const parsed = v.safeParse(SearchPurchaseRecognitionsQuerySchema, c.req.query());
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }
    const csvContent = await getService(c).exportCsv(parsed.output);
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="purchase_recognitions_export_${todayJst()}.csv"`,
    });
  },
);

// ==========================================
// 3. CSVインポート
// ==========================================
purchaseRecognitionsRouter.post(
  "/bulk-register",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.create,
    summary: "仕入CSVインポート",
    tags: ["purchase-recognitions"],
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
// 発注から選択(ピッカー)用: 発注明細ごとの残数量取得
// ==========================================
purchaseRecognitionsRouter.get(
  "/order-progress/:orderId",
  describeApiRoute({
    summary: "発注明細ごとの仕入残数量取得(発注から選択ピッカー用)",
    tags: ["purchase-recognitions"],
    responseSchema: orderRecognitionProgressResponseSchema,
    responses: {
      200: { description: "発注明細ごとの残数量一覧", schema: orderRecognitionProgressResponseSchema },
      404: { description: "対象の発注が見つからない" },
    },
  }),
  async (c) => {
    const orderId = c.req.param("orderId");
    const result = await getService(c).getOrderRecognitionProgress(orderId);
    return c.json(result);
  },
);

// ==========================================
// 4. 個別詳細取得
// ==========================================
purchaseRecognitionsRouter.get(
  "/:id",
  describeApiRoute({
    summary: "仕入個別詳細取得",
    tags: ["purchase-recognitions"],
    responseSchema: purchaseRecognitionDetailResponseSchema,
    responses: {
      200: { description: "仕入詳細", schema: purchaseRecognitionDetailResponseSchema },
      404: { description: "対象の仕入が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const detail = await getService(c).getRecognitionDetail(id);
    if (!detail) {
      return c.json({ success: false, message: "対象の仕入が見つかりません" }, 404);
    }
    return c.json(detail);
  },
);

// ==========================================
// 5. 新規登録
// ==========================================
purchaseRecognitionsRouter.post(
  "/register",
  describeApiRoute({
    permission: permission.create,
    summary: "仕入新規登録",
    tags: ["purchase-recognitions"],
    responseSchema: purchaseRecognitionMutationResponseSchema,
    responses: {
      200: { description: "登録成功", schema: purchaseRecognitionMutationResponseSchema },
      400: { description: "recognitionData未送信、JSON不正、またはバリデーションエラー" },
    },
  }),
  async (c) => {
    const formData = await c.req.formData();
    const dataStr = formData.get("recognitionData") as string;
    if (!dataStr) {
      return c.json(
        { success: false, message: "仕入データ(recognitionData)が送信されていません" },
        400,
      );
    }

    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(dataStr);
    } catch {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(PurchaseRecognitionPayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).createRecognition(formData, parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 6. 修正
// ==========================================
purchaseRecognitionsRouter.put(
  "/:id",
  describeApiRoute({
    permission: permission.update,
    summary: "仕入修正",
    tags: ["purchase-recognitions"],
    responseSchema: purchaseRecognitionMutationResponseSchema,
    responses: {
      200: { description: "更新成功", schema: purchaseRecognitionMutationResponseSchema },
      400: { description: "修正データ未送信、JSON不正、またはバリデーションエラー" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const formData = await c.req.formData();
    const dataStr = formData.get("recognitionData") as string;
    if (!dataStr) {
      return c.json({ success: false, message: "修正データが見つかりません" }, 400);
    }

    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(dataStr);
    } catch {
      return c.json({ success: false, message: "JSONフォーマットが不正です" }, 400);
    }

    const parsed = v.safeParse(PurchaseRecognitionPayloadSchema, jsonBody);
    if (!parsed.success) {
      return respondValidationError(c, parsed.issues);
    }

    const result = await getService(c).updateRecognition(id, formData, parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 7. 削除
// ==========================================
purchaseRecognitionsRouter.delete(
  "/:id",
  describeApiRoute({
    permission: permission.delete,
    summary: "仕入削除",
    tags: ["purchase-recognitions"],
    responseSchema: purchaseRecognitionMutationResponseSchema,
    responses: { 200: { description: "削除成功", schema: purchaseRecognitionMutationResponseSchema } },
  }),
  async (c) => {
    const id = c.req.param("id");
    const result = await getService(c).deleteRecognition(id);
    return c.json(result);
  },
);

// ==========================================
// 8. 承認申請提出
// ==========================================
purchaseRecognitionsRouter.post(
  "/:id/submit-for-approval",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.update,
    summary: "仕入の承認申請",
    tags: ["purchase-recognitions"],
    responses: {
      200: { description: "申請成功(または承認機能OFF時は直接確定)" },
      400: { description: "下書き状態でない、または承認フロー未定義等" },
      404: { description: "対象の仕入が見つからない" },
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
purchaseRecognitionsRouter.post(
  "/:id/request-deletion",
  describeApiRoute({
    responseSchema: successMessageResponseSchema,
    permission: permission.delete,
    summary: "仕入の削除申請(または未申請DRAFTの直接削除)",
    tags: ["purchase-recognitions"],
    responses: {
      200: { description: "削除成功、または削除申請の申請成功" },
      400: { description: "承認処理中等、削除申請できない状態" },
      404: { description: "対象の仕入が見つからない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const result = await getService(c).requestRecognitionDeletion(id);
    return c.json(result);
  },
);

// ==========================================
// 10. PDF生成
// ==========================================

// PERF-07 B-3・B-4: ブラウザで PDF を作るためのデータ(GET /:id/pdf-source)と、ブラウザが作った PDF の受け取り(POST /:id/pdf)
registerBrowserPdfRoutes(purchaseRecognitionsRouter, {
  tag: "purchase-recognitions",
  label: "仕入計上書",
  resource: "purchase_receipts",
  build: (c, id, withLayout) => getService(c).buildPdfSource(id, withLayout),
  store: (c, id, pdf, built, uploadedBy) => getService(c).storePdf(id, pdf, built, uploadedBy),
});

// ==========================================
// 添付ファイルのストリーミング配信・ダウンロード
// ==========================================
purchaseRecognitionsRouter.get(
  "/download/:id/:attachmentId",
  describeApiRoute({
    summary: "仕入添付ファイル配信・ダウンロード",
    tags: ["purchase-recognitions"],
    responses: {
      200: { description: "ファイル本体" },
      404: { description: "R2上に実体ファイルが存在しない" },
    },
  }),
  async (c) => {
    const id = c.req.param("id");
    const attachmentId = c.req.param("attachmentId");

    const { attachment } = await getService(c).getDownloadStream(id, attachmentId);

    const fileObject = await getWithFallback({ primary: c.env.PURCHASE_RECOGNITIONS_BUCKET, legacy: c.env.QUATES_BUCKET }, attachment.attachmentR2Path!);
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

export { purchaseRecognitionsRouter };
