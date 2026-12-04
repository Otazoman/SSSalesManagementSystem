import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import type { Env } from "../../../types/env";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { describeApiRoute, describeMutationRoute, describeDeleteRoute, describeCsvImportRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import { createRequestScope } from "../../../platform/http/request-scope";
import type { AppContext } from "../../../platform/http/app-context";
import { successMessageResponseSchema } from "shared/validation/success-message";
import {
  createItemCategorySchema,
  updateItemCategorySchema,
  replaceItemCategoryItemsSchema,
  itemCategoryListQuerySchema,
  itemCategoryListResponseSchema,
  itemCategoryItemsResponseSchema,
  replaceItemCategoryItemsResponseSchema,
} from "shared/analytics/item-categories";
import { ItemCategoriesRepository } from "./item-categories.repository";
import { ItemCategoriesService } from "./item-categories.service";

// 分析の品目の分類(GET/POST /api/analytics/item-categories)。分析専用の分類で、承認の対象にしない。
// 権限は画面(analytics_item_categories)で確かめる(describeApiRoute の permission と、書き込みの前の確認は同じ宣言)
export const analyticsItemCategoriesRouter = new Hono<{ Bindings: Env }>();

analyticsItemCategoriesRouter.onError((err, c) => respondError(c, err));

const permission = screenPermissions("analytics_item_categories");
const TAGS = ["analytics"];

// 1リクエストごとに1回だけ組み立てる(リクエストの入れ物・リポジトリ・service)
async function assemble(c: AppContext) {
  const repo = new ItemCategoriesRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  return { service: new ItemCategoriesService(repo, scope) };
}

const CSV_DOWNLOAD_RESPONSE = { 200: { description: "BOM付きCSV(text/csv)" } };

// 1. 一覧 (GET /)
analyticsItemCategoriesRouter.get(
  "/",
  describeApiRoute({
    summary: "品目の分類の一覧",
    tags: TAGS,
    query: itemCategoryListQuerySchema,
    responseSchema: itemCategoryListResponseSchema,
    permission: permission.read,
    responses: {
      200: {
        description: "分類の一覧(並び順・コードの順)。includeInactive=true の時は無効の分類も含める。itemCount は紐づく品目の数",
        schema: itemCategoryListResponseSchema,
      },
    },
  }),
  vValidator("query", itemCategoryListQuerySchema, validationHook()),
  async (c) => {
    try {
      const { includeInactive } = c.req.valid("query");
      const { service } = await assemble(c);
      return c.json(await service.listCategories(includeInactive === "true"));
    } catch (err) {
      return respondError(c, err, "品目の分類の一覧の取得に失敗しました");
    }
  },
);

// 2. 新規登録 (POST /)
analyticsItemCategoriesRouter.post(
  "/",
  describeMutationRoute({
    permission: permission.create,
    summary: "品目の分類の新規登録",
    tags: TAGS,
    json: createItemCategorySchema,
    successDescription: "登録成功",
    errors: [{ status: 400, description: "分類コードの重複、または不正な入力" }],
  }),
  vValidator("json", createItemCategorySchema, validationHook()),
  async (c) => {
    try {
      const input = c.req.valid("json");
      const { service } = await assemble(c);
      await service.createCategory(input);
      return c.json({ success: true, message: "分類を登録しました" });
    } catch (err) {
      return respondError(c, err, "登録処理で内部エラーが発生しました");
    }
  },
);

// 3. CSV ダウンロード(分類) (GET /csv-download)
analyticsItemCategoriesRouter.get(
  "/csv-download",
  describeApiRoute({
    summary: "品目の分類のCSVダウンロード",
    tags: TAGS,
    permission: permission.read,
    responses: CSV_DOWNLOAD_RESPONSE,
  }),
  async (c) => {
    try {
      const { service } = await assemble(c);
      const csv = await service.exportCategoriesCsv();
      return c.body(csv, 200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="item_categories_export_${Date.now()}.csv"`,
      });
    } catch (err) {
      return respondError(c, err, "CSV生成エラー");
    }
  },
);

// 4. CSV 取込(分類) (POST /bulk-register)
analyticsItemCategoriesRouter.post(
  "/bulk-register",
  describeCsvImportRoute({
    permission: permission.create,
    summary: "品目の分類CSVインポート(分類コードで登録・更新)",
    tags: TAGS,
    successDescription: "インポート成功",
    errors: [{ status: 400, description: "ファイル未添付・ヘッダー不正・行ごとの誤り(何も書き込まない)" }],
  }),
  async (c) => {
    try {
      const { service } = await assemble(c);
      const count = await service.importCategoriesCsv();
      return c.json({
        success: true,
        message: count === 0 ? "取り込むデータがありませんでした" : `CSVから ${count} 件の分類を取り込みました`,
      });
    } catch (err) {
      return respondError(c, err, "インポートに失敗しました");
    }
  },
);

// 5. CSV ダウンロード(分類と品目の紐づけ) (GET /assignments/csv-download)
analyticsItemCategoriesRouter.get(
  "/assignments/csv-download",
  describeApiRoute({
    summary: "品目の分類と品目の紐づけのCSVダウンロード",
    tags: TAGS,
    permission: permission.read,
    responses: CSV_DOWNLOAD_RESPONSE,
  }),
  async (c) => {
    try {
      const { service } = await assemble(c);
      const csv = await service.exportAssignmentsCsv();
      return c.body(csv, 200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="item_category_items_export_${Date.now()}.csv"`,
      });
    } catch (err) {
      return respondError(c, err, "CSV生成エラー");
    }
  },
);

// 6. CSV 取込(分類と品目の紐づけ) (POST /assignments/bulk-register)
analyticsItemCategoriesRouter.post(
  "/assignments/bulk-register",
  describeCsvImportRoute({
    permission: permission.update,
    summary: "品目の分類と品目の紐づけのCSVインポート(CSVに出た分類ごとに置き換え)",
    tags: TAGS,
    successDescription: "インポート成功",
    errors: [{ status: 400, description: "ファイル未添付・ヘッダー不正・存在しない分類/品目コードなど(何も書き込まない)" }],
  }),
  async (c) => {
    try {
      const { service } = await assemble(c);
      const result = await service.importAssignmentsCsv();
      return c.json({
        success: true,
        message:
          result.categories === 0
            ? "取り込むデータがありませんでした"
            : `CSVから ${result.categories} 件の分類に、${result.assignments} 件の品目の紐づけを取り込みました`,
      });
    } catch (err) {
      return respondError(c, err, "インポートに失敗しました");
    }
  },
);

// 7. 分類の品目の一覧 (GET /:code/items)
analyticsItemCategoriesRouter.get(
  "/:code/items",
  describeApiRoute({
    summary: "分類に紐づく品目の一覧",
    tags: TAGS,
    permission: permission.read,
    responseSchema: itemCategoryItemsResponseSchema,
    responses: {
      200: { description: "分類に紐づく品目(品目コードの順)", schema: itemCategoryItemsResponseSchema },
      404: { description: "対象の分類が見つからない" },
    },
  }),
  async (c) => {
    try {
      const { service } = await assemble(c);
      return c.json(await service.getItems(c.req.param("code").trim().toUpperCase()));
    } catch (err) {
      return respondError(c, err, "品目の取得に失敗しました");
    }
  },
);

// 8. 分類の品目の置き換え (PUT /:code/items)
analyticsItemCategoriesRouter.put(
  "/:code/items",
  describeMutationRoute({
    permission: permission.update,
    summary: "分類に紐づく品目の置き換え",
    tags: TAGS,
    json: replaceItemCategoryItemsSchema,
    successDescription: "置き換え成功(itemIds の全体で置き換える。空配列は紐づけを全て外す)",
    successSchema: replaceItemCategoryItemsResponseSchema,
    errors: [
      { status: 400, description: "品目マスタに無い品目コードがある(何も書き込まない)" },
      { status: 404, description: "対象の分類が見つからない" },
    ],
  }),
  vValidator("json", replaceItemCategoryItemsSchema, validationHook()),
  async (c) => {
    try {
      const { itemIds } = c.req.valid("json");
      const { service } = await assemble(c);
      const count = await service.replaceItems(c.req.param("code").trim().toUpperCase(), itemIds);
      return c.json({ success: true, message: "紐づけを更新しました", count });
    } catch (err) {
      return respondError(c, err, "紐づけの更新に失敗しました");
    }
  },
);

// 9. 更新 (PUT /:code)
analyticsItemCategoriesRouter.put(
  "/:code",
  describeMutationRoute({
    permission: permission.update,
    summary: "品目の分類の更新",
    tags: TAGS,
    json: updateItemCategorySchema,
    successDescription: "更新成功",
    errors: [{ status: 404, description: "対象の分類が見つからない" }],
  }),
  vValidator("json", updateItemCategorySchema, validationHook()),
  async (c) => {
    try {
      const input = c.req.valid("json");
      const { service } = await assemble(c);
      await service.updateCategory(c.req.param("code").trim().toUpperCase(), input);
      return c.json({ success: true, message: "分類を更新しました" });
    } catch (err) {
      return respondError(c, err, "更新失敗、または不正な入力です");
    }
  },
);

// 10. 削除 (DELETE /:code)(紐づけも一緒に消す)
analyticsItemCategoriesRouter.delete(
  "/:code",
  describeDeleteRoute({
    permission: permission.delete,
    summary: "品目の分類の削除(紐づけも消す)",
    tags: TAGS,
    successDescription: "削除成功",
    successSchema: successMessageResponseSchema,
    errors: [{ status: 404, description: "対象の分類が見つからない" }],
  }),
  async (c) => {
    try {
      const { service } = await assemble(c);
      await service.deleteCategory(c.req.param("code").trim().toUpperCase());
      return c.json({ success: true, message: "分類を削除しました" });
    } catch (err) {
      return respondError(c, err, "削除失敗");
    }
  },
);
