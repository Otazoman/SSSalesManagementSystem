import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import { Env } from "../../../types/env";
import { ItemReorderSettingsService } from "./item-reorder-settings.service";
import { csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import { ItemReorderSettingsRepository } from "./item-reorder-settings.repository";
import { createRequestScope } from "../../../platform/http/request-scope";
import {
  ItemReorderSettingPayloadSchema,
  itemReorderSettingListResponseSchema,
  itemReorderLowStockCandidatesResponseSchema,
  registerItemReorderSettingResponseSchema,
  itemReorderSettingMessageResponseSchema,
} from "./item-reorder-settings.schema";
import { validationHook, respondError } from "../../../platform/http/error-handler";
import {
  describeListRoute,
  describeMutationRoute,
  describeDeleteRoute,
  describeApiRoute,
  describeCsvDownloadRoute,
} from "../../../platform/openapi/describe-route";
import { todayJst } from "shared/date/jst-date";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import type { AppContext } from "../../../platform/http/app-context";
import { successMessageResponseSchema } from "shared/validation/success-message";

const itemReorderSettingsRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(master_item_reorder_settings)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("master_item_reorder_settings");

itemReorderSettingsRouter.onError((err, c) => respondError(c, err));

function getService(c: AppContext): ItemReorderSettingsService {
  const repo = new ItemReorderSettingsRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  return new ItemReorderSettingsService(repo, scope);
}

// ==========================================
// 一覧取得
// ==========================================
itemReorderSettingsRouter.get(
  "/",
  describeListRoute({
    summary: "発注点/安全在庫マスタ一覧取得",
    tags: ["item-reorder-settings"],
    itemDescription: "発注点/安全在庫マスタ(品目×倉庫)",
    responseSchema: itemReorderSettingListResponseSchema,
  }),
  async (c) => {
    const query = c.req.query();
    const result = await getService(c).getAll({ sortBy: query.sortBy, sortOrder: query.sortOrder });
    return c.json(result);
  },
);

// ==========================================
// CSVエクスポート
// ==========================================
itemReorderSettingsRouter.get(
  "/csv-download",
  describeCsvDownloadRoute({ summary: "発注点/安全在庫マスタCSVダウンロード", tags: ["item-reorder-settings"] }),
  async (c) => {
    const csvContent = await getService(c).exportCsv();
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="item_reorder_settings_export_${todayJst()}.csv"`,
    });
  },
);

// ==========================================
// CSVインポート
// ==========================================
itemReorderSettingsRouter.post(
  "/bulk-register",
  describeApiRoute({
    permission: permission.create,
    summary: "発注点/安全在庫マスタCSVインポート",
    tags: ["item-reorder-settings"],
    responses: {
      200: { description: "インポート成功" },
      400: { description: "CSVファイル未添付" },
    },
    responseSchema: successMessageResponseSchema,
  }),
  async (c) => {
    const { count, approvalOn } = await getService(c).importCsv();
    return c.json({
      success: true,
      message: approvalOn
        ? csvApprovalImportMessage(count, "temporary")
        : `${count}件のデータをインポートしました`,
    });
  },
);

// ==========================================
// 欠品自動提案②(発注点/安全在庫方式): 低在庫候補一覧
// ==========================================
itemReorderSettingsRouter.get(
  "/low-stock-candidates",
  describeApiRoute({
    summary: "発注点を下回った品目×倉庫の候補一覧(欠品自動提案②)",
    tags: ["item-reorder-settings"],
    responseSchema: itemReorderLowStockCandidatesResponseSchema,
    responses: {
      200: { description: "候補一覧", schema: itemReorderLowStockCandidatesResponseSchema },
    },
  }),
  async (c) => {
    const result = await getService(c).getLowStockCandidates();
    return c.json(result);
  },
);

// ==========================================
// 新規登録
// ==========================================
itemReorderSettingsRouter.post(
  "/register",
  describeMutationRoute({
    permission: permission.create,
    summary: "発注点/安全在庫マスタ新規登録",
    tags: ["item-reorder-settings"],
    json: ItemReorderSettingPayloadSchema,
    successDescription: "登録成功",
    successSchema: registerItemReorderSettingResponseSchema,
  }),
  vValidator("json", ItemReorderSettingPayloadSchema, validationHook()),
  async (c) => {
    const input = c.req.valid("json");
    const result = await getService(c).create(input);
    return c.json({ success: true, message: "発注点/安全在庫設定を登録しました", id: result.id, status: result.status });
  },
);

// ==========================================
// 更新
// ==========================================
itemReorderSettingsRouter.put(
  "/:id",
  describeMutationRoute({
    permission: permission.update,
    summary: "発注点/安全在庫マスタ更新",
    tags: ["item-reorder-settings"],
    json: ItemReorderSettingPayloadSchema,
    successDescription: "更新成功",
    successSchema: itemReorderSettingMessageResponseSchema,
  }),
  vValidator("json", ItemReorderSettingPayloadSchema, validationHook()),
  async (c) => {
    const id = c.req.param("id");
    const input = c.req.valid("json");
    await getService(c).update(id, input);
    return c.json({ success: true, message: "発注点/安全在庫設定を更新しました" });
  },
);

// ==========================================
// 削除
// ==========================================
itemReorderSettingsRouter.delete(
  "/:id",
  describeDeleteRoute({
    permission: permission.delete,
    summary: "発注点/安全在庫マスタ削除",
    tags: ["item-reorder-settings"],
    successDescription: "削除成功",
    successSchema: successMessageResponseSchema,
  }),
  async (c) => {
    const id = c.req.param("id");
    await getService(c).delete(id);
    return c.json({ success: true, message: "発注点/安全在庫設定を削除しました" });
  },
);

export { itemReorderSettingsRouter };
