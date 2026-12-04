import { Hono } from "hono";
import * as v from "valibot";
import { drizzle } from "drizzle-orm/d1";
import type { Env } from "../../../types/env";
import type { AppContext } from "../../../platform/http/app-context";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { createRequestScope } from "../../../platform/http/request-scope";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import * as schema from "../../../db/schema";
import { ExtractQuerySchema, extractPreviewResponseSchema, type ExtractQuery } from "shared/analytics/extract";
import { ExtractService, EXTRACT_RESOURCE_KEY, extractCsvFileName } from "./extract.service";

// 伝票データの抽出(GET /api/analytics/extract と /api/analytics/extract/csv-download)。
// 画面の権限は analytics_extract の read(API は GET のみ)
export const analyticsExtractRouter = new Hono<{ Bindings: Env }>();

analyticsExtractRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions(EXTRACT_RESOURCE_KEY);

/** 空の値(未指定と同じ)は省いてから検査する */
function parseQuery(c: AppContext) {
  const raw = Object.fromEntries(Object.entries(c.req.query()).filter(([, value]) => value !== ""));
  return v.safeParse(ExtractQuerySchema, raw);
}

function serviceOf(c: AppContext): ExtractService {
  const db = drizzle(c.env.DB, { schema });
  const scope = createRequestScope(c, () => resolveOperatorEmployeeNumber(c, db));
  return new ExtractService(db, scope);
}

// ==========================================
// 1. プレビュー(先頭の行と総件数)
// ==========================================
analyticsExtractRouter.get(
  "/",
  describeApiRoute({
    summary: "伝票データの抽出(プレビュー)",
    tags: ["analytics"],
    query: ExtractQuerySchema,
    permission: permission.read,
    responseSchema: extractPreviewResponseSchema,
    responses: {
      200: { description: "先頭の行(最大100行)・列の定義・総件数" },
      400: { description: "種類・日付・状態の指定が不正" },
    },
  }),
  async (c) => {
    const parsed = parseQuery(c);
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    const result = await serviceOf(c).preview(parsed.output);
    return c.json(result);
  },
);

// ==========================================
// 2. CSV(BOM 付き・明細1行ごと。上限は 10,000 行)
// ==========================================
analyticsExtractRouter.get(
  "/csv-download",
  describeApiRoute({
    summary: "伝票データの抽出(CSVダウンロード)",
    tags: ["analytics"],
    query: ExtractQuerySchema,
    permission: permission.read,
    responses: {
      200: { description: "BOM付きCSVファイル(text/csv)" },
      400: { description: "種類・日付・状態の指定が不正、または件数が上限(10,000行)を超える" },
    },
  }),
  async (c) => {
    const parsed = parseQuery(c);
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    const query: ExtractQuery = parsed.output;
    const csvContent = await serviceOf(c).exportCsv(query);
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${extractCsvFileName(query.type)}"`,
    });
  },
);
