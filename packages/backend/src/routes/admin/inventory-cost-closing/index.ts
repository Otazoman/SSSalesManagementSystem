import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { parsePaginationParams } from "../../../platform/http/pagination";
import { BadRequestError } from "../../../platform/http/http-error";
import { describeApiRoute, describeCsvImportRoute, describeMutationRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createRequestScope } from "../../../platform/http/request-scope";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { createDb } from "../../../platform/db/create-db";
import type { AppContext } from "../../../platform/http/app-context";
import { todayJst } from "shared/date/jst-date";
import { successMessageResponseSchema } from "shared/validation/success-message";
import {
  closeInventoryCostMonthInputSchema,
  inventoryCostClosingResultSchema,
  inventoryCostClosingStatusSchema,
  inventoryMonthDetailResponseSchema,
  inventoryOpeningCostListSchema,
  recloseInventoryCostInputSchema,
} from "shared/accounting/inventory-cost-closing";
import { InventoryCostClosingService } from "./inventory-cost-closing.service";
import { isValidClosingMonth } from "./inventory-cost-closing.months";

// 在庫の月次の締め(月別総平均法)。GET /api/inventory-cost-closing
// 画面(accounting_inventory_cost_closing)の閲覧は read、締め・締め直し・期首の単価の CSV 取込は update
export const inventoryCostClosingRouter = new Hono<{ Bindings: Env }>();

inventoryCostClosingRouter.onError((err, c) => respondError(c, err));

const screen = screenPermissions("accounting_inventory_cost_closing");

const getService = (c: AppContext): InventoryCostClosingService => {
  const scope = createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)));
  return new InventoryCostClosingService(scope.db, scope);
};

// 締めの状況(締めた月・次に締める月・警告・期首の単価の件数)
inventoryCostClosingRouter.get(
  "/status",
  describeApiRoute({
    summary: "在庫の月次の締めの状況(締めた月・次に締める月・警告)",
    tags: ["inventory-cost-closing"],
    permission: screen.read,
    responseSchema: inventoryCostClosingStatusSchema,
    responses: {
      200: { description: "締めの状況", schema: inventoryCostClosingStatusSchema },
    },
  }),
  async (c) => c.json(await getService(c).getStatus()),
);

// 月を締める(最初の1回は月を選ぶ。以後は締めた月の翌月だけ。今月以降は締められない)
inventoryCostClosingRouter.post(
  "/close",
  describeMutationRoute({
    permission: screen.update,
    summary: "在庫の月を締める(月別総平均法の単価を計算して保存)",
    tags: ["inventory-cost-closing"],
    json: closeInventoryCostMonthInputSchema,
    successDescription: "締め成功",
    errors: [
      { status: 400, description: "月の形式不正・今月以降・飛び番号など締められない月" },
    ],
    successSchema: inventoryCostClosingResultSchema,
  }),
  vValidator("json", closeInventoryCostMonthInputSchema, validationHook()),
  async (c) => {
    const body = c.req.valid("json");
    return c.json(await getService(c).close(body.month));
  },
);

// 締めた月を締め直す(その月以降の締めた月を古い順に計算し直す。一度に最大12か月。続きは nextMonth)
inventoryCostClosingRouter.post(
  "/reclose",
  describeMutationRoute({
    permission: screen.update,
    summary: "締めた在庫の月を締め直す(その月以降を計算し直す)",
    tags: ["inventory-cost-closing"],
    json: recloseInventoryCostInputSchema,
    successDescription: "締め直し成功(続きがあれば nextMonth を fromMonth にして呼ぶ)",
    errors: [{ status: 400, description: "締めた月ではない" }],
    successSchema: inventoryCostClosingResultSchema,
  }),
  vValidator("json", recloseInventoryCostInputSchema, validationHook()),
  async (c) => {
    const body = c.req.valid("json");
    return c.json(await getService(c).reclose(body.fromMonth));
  },
);

// 締めた月の明細(品目ごと。ページング)
inventoryCostClosingRouter.get(
  "/months/:month",
  describeApiRoute({
    summary: "締めた月の明細(品目ごとの期首・仕入・期末と単価)",
    tags: ["inventory-cost-closing"],
    permission: screen.read,
    responseSchema: inventoryMonthDetailResponseSchema,
    responses: {
      200: { description: "締めた月の明細(ページング付き)", schema: inventoryMonthDetailResponseSchema },
      400: { description: "月の形式が不正" },
      404: { description: "その月は締めていない" },
    },
  }),
  async (c) => {
    const month = c.req.param("month");
    if (!isValidClosingMonth(month)) throw new BadRequestError("月の形式が不正です(YYYY-MM)");
    const params = parsePaginationParams(c.req.query());
    return c.json(await getService(c).getMonthDetail(month, params));
  },
);

// 期首の単価の一覧
inventoryCostClosingRouter.get(
  "/opening-costs",
  describeApiRoute({
    summary: "期首の在庫の単価の一覧(CSV取込と自動計算)",
    tags: ["inventory-cost-closing"],
    permission: screen.read,
    responseSchema: inventoryOpeningCostListSchema,
    responses: {
      200: { description: "期首の単価の配列", schema: inventoryOpeningCostListSchema },
    },
  }),
  async (c) => c.json(await getService(c).listOpeningCosts()),
);

// 期首の単価の CSV 出力
inventoryCostClosingRouter.get(
  "/opening-costs/csv-download",
  describeApiRoute({
    summary: "期首の在庫の単価のCSVダウンロード",
    tags: ["inventory-cost-closing"],
    permission: screen.read,
    responses: { 200: { description: "BOM付きCSV(text/csv)。そのまま取込み直せる形" } },
  }),
  async (c) => {
    const csv = await getService(c).exportOpeningCostsCsv();
    return c.body(csv, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="inventory_opening_costs_${todayJst()}.csv"`,
    });
  },
);

// 期首の単価の CSV 取込(1行でも不正なら何も登録しない)
inventoryCostClosingRouter.post(
  "/opening-costs/bulk-register",
  describeCsvImportRoute({
    permission: screen.update,
    summary: "期首の在庫の単価のCSVインポート(品目コード・単価)",
    tags: ["inventory-cost-closing"],
    successSchema: successMessageResponseSchema,
    errors: [{ status: 400, description: "CSVの不備(行番号つきのメッセージ)" }],
  }),
  async (c) => {
    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return c.json({ success: false, message: "CSVファイルを選択してください" }, 400);
    }
    const count = await getService(c).importOpeningCostsCsv(await file.text());
    return c.json({
      success: true,
      message: `CSVから ${count} 件の期首の単価を登録・更新しました。期首の単価は、最初に締めた月を締め直した時に反映されます(まだ締めていなければ最初の締めから)`,
    });
  },
);
