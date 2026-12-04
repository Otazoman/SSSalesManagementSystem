import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import { Env } from "../../../types/env";
import { UnitsService } from "./units.service";
import { UnitsRepository } from "./units.repository";
import { createRequestScope } from "../../../platform/http/request-scope";
import { csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import {
  createUnitSchema,
  updateUnitSchema,
  unitListQuerySchema,
  unitListResponseSchema,
  registerUnitResponseSchema,
} from "./units.schema";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { parsePaginationParams } from "../../../platform/http/pagination";
import {
  describeListRoute,
  describeMutationRoute,
  describeDeleteRoute,
  describeCsvDownloadRoute,
  describeCsvImportRoute,
} from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import type { AppContext } from "../../../platform/http/app-context";
import { successMessageResponseSchema } from "shared/validation/success-message";

const unitsRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(master_units)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("master_units");

// 1リクエストごとに1回だけ組み立てる: リクエストの入れ物(scope)・リポジトリ・service(19-07 案B・19-08 案C)。
// c から取る値(操作者の解決・監査ログ・フォームデータ)は、ここで作る scope だけが持つ
function assemble(c: AppContext) {
  const repo = new UnitsRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  return { service: new UnitsService(repo, scope) };
}

// 1. 一覧取得 (GET /)
// page/limit未指定時は従来通り配列を返す(後方互換)。指定時のみ{data,pagination}形式で返す。
unitsRouter.get(
  "/",
  describeListRoute({
    summary: "単位マスタ一覧取得",
    tags: ["units"],
    itemDescription: "単位マスタ",
    query: unitListQuerySchema,
    responseSchema: unitListResponseSchema,
  }),
  async (c) => {
  try {
    const { service } = assemble(c);
    const query = c.req.query();
    const status = query.status || undefined;
    const sort = { sortBy: query.sortBy, sortOrder: query.sortOrder };
    if (query.page === undefined && query.limit === undefined) {
      const result = await service.getAllUnits(status, sort);
      return c.json(result);
    }
    const params = parsePaginationParams(query);
    const result = await service.getUnitsPage(params, status, sort);
    return c.json(result);
  } catch (err) {
    return respondError(c, err, "単位一覧の取得に失敗しました");
  }
});

// 2. 新規登録 (POST /register)
unitsRouter.post(
  "/register",
  describeMutationRoute({
    permission: permission.create,
    summary: "単位マスタ新規登録",
    tags: ["units"],
    json: createUnitSchema,
    successDescription: "登録成功",
    successSchema: registerUnitResponseSchema,
    errors: [{ status: 400, description: "重複した単位コード、または不正な入力" }],
  }),
  vValidator("json", createUnitSchema, validationHook()),
  async (c) => {
    try {
      const input = c.req.valid("json");
      const { service } = assemble(c);
      const result = await service.registerUnit(input);
      return c.json({
        success: true,
        message: "単位を登録しました",
        status: result.status,
      });
    } catch (err) {
      return respondError(c, err, "登録処理で内部エラーが発生しました");
    }
  },
);

// 3. 削除 (DELETE /:code)
unitsRouter.delete(
  "/:code",
  describeDeleteRoute({
    permission: permission.delete,
    summary: "単位マスタ削除",
    tags: ["units"],
    successDescription: "削除成功",
    successSchema: successMessageResponseSchema,
    errors: [{ status: 400, description: "他マスタから参照されているため削除不可" }],
  }),
  async (c) => {
  const code = c.req.param("code");
  try {
    const { service } = assemble(c);
    await service.deleteUnit(code);
    return c.json({ success: true, message: "単位を削除しました" });
  } catch (err) {
    return respondError(c, err, "削除失敗");
  }
});

// 4. 更新 (PUT /:code)
unitsRouter.put(
  "/:code",
  describeMutationRoute({
    permission: permission.update,
    summary: "単位マスタ更新",
    tags: ["units"],
    json: updateUnitSchema,
    successDescription: "更新成功",
    errors: [{ status: 404, description: "対象の単位が見つからない" }],
    successSchema: successMessageResponseSchema,
  }),
  vValidator("json", updateUnitSchema, validationHook()),
  async (c) => {
  const code = c.req.param("code").toUpperCase().trim();
  try {
    const input = c.req.valid("json");
    const { service } = assemble(c);
    await service.updateUnit(code, input);
    return c.json({ success: true, message: "単位を更新しました" });
  } catch (err) {
    return respondError(c, err, "更新失敗、または不正な入力です");
  }
});

// 4.5 無効化 (POST /:code/suspend)
unitsRouter.post(
  "/:code/suspend",
  describeMutationRoute({
    permission: permission.delete,
    summary: "単位マスタ無効化",
    tags: ["units"],
    successDescription: "無効化成功",
    errors: [{ status: 404, description: "対象の単位が見つからない" }],
    successSchema: successMessageResponseSchema,
  }),
  async (c) => {
  const code = c.req.param("code");
  try {
    const { service } = assemble(c);
    await service.suspendUnit(code);
    return c.json({ success: true, message: "単位を無効化しました" });
  } catch (err) {
    return respondError(c, err, "無効化に失敗しました");
  }
});

// 5. CSVダウンロード (GET /csv/download)
unitsRouter.get(
  "/csv-download",
  describeCsvDownloadRoute({
    summary: "単位マスタCSVダウンロード",
    tags: ["units"],
  }),
  async (c) => {
  try {
    const { service } = assemble(c);
    const csvContent = await service.exportCsv();
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="units_export_${Date.now()}.csv"`,
    });
  } catch (err) {
    return respondError(c, err, "CSV生成エラー");
  }
});

// 6. CSVインポート (POST /csv/import)
unitsRouter.post(
  "/bulk-register",
  describeCsvImportRoute({
    permission: permission.create,
    summary: "単位マスタCSVインポート",
    tags: ["units"],
    successDescription: "インポート成功",
    successSchema: successMessageResponseSchema,
    errors: [{ status: 400, description: "ファイル未添付などの入力エラー" }],
  }),
  async (c) => {
  try {
    const { service } = assemble(c);
    const successCount = await service.importCsv();

    if (successCount === 0) {
      return c.json({
        success: true,
        message: "同期する有効なデータがありませんでした",
      });
    }

    if (await service.isApprovalImportEnabled()) {
      return c.json({
        success: true,
        message: csvApprovalImportMessage(successCount, "temporary"),
      });
    }

    return c.json({
      success: true,
      message: `CSVから ${successCount} 件の単位データを安全に同期しました`,
    });
  } catch (err) {
    return respondError(c, err, "インポートに失敗しました");
  }
});

export { unitsRouter };
