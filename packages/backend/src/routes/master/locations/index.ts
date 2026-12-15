import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import { Env } from "../../../types/env";
import { LocationsRepository } from "./locations.repository";
import { LocationsService } from "./locations.service";
import { createRequestScope } from "../../../platform/http/request-scope";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { parsePaginationParams } from "../../../platform/http/pagination";
import { parseIdsParam } from "../../../platform/http/ids-param";
import {
  describeApiRoute,
  describeListRoute,
  describeMutationRoute,
  describeDeleteRoute,
  describeCsvDownloadRoute,
  describeCsvImportRoute,
} from "../../../platform/openapi/describe-route";
import {
  getLocationsQuerySchema,
  locationListQuerySchema,
  locationListResponseSchema,
  locationIdsQuerySchema,
  locationByIdsResponseSchema,
  registerLocationSchema,
  registerLocationResponseSchema,
  updateLocationSchema,
  IdParamSchema,
} from "./locations.schema";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import type { AppContext } from "../../../platform/http/app-context";
import { successMessageResponseSchema } from "shared/validation/success-message";

const locationsRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(master_locations)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("master_locations");

// 1リクエストごとに1回だけ組み立てる: リクエストの入れ物(scope)・リポジトリ・service(19-07 案B・19-08 案C)。
// c から取る値(操作者の解決・監査ログ・フォームデータ)は、ここで作る scope だけが持つ
function assemble(c: AppContext) {
  const repo = new LocationsRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  return { service: new LocationsService(repo, scope) };
}

// 1. 一覧取得
// page/limit未指定時は従来通り配列を返す(後方互換)。指定時のみ{data,pagination}形式で返す。
locationsRouter.get(
  "/",
  describeListRoute({
    summary: "ロケーションマスタ一覧取得",
    tags: ["locations"],
    query: locationListQuerySchema,
    itemDescription: "ロケーションマスタ",
    responseSchema: locationListResponseSchema,
  }),
  vValidator("query", getLocationsQuerySchema, validationHook()),
  async (c) => {
    try {
      const query = c.req.valid("query");
      const { service } = assemble(c);
      const rawQuery = c.req.query();
      const sort = { sortBy: query.sortBy, sortOrder: query.sortOrder };
      if (rawQuery.page === undefined && rawQuery.limit === undefined) {
        const result = await service.getLocations(query, sort);
        return c.json(result);
      }
      const params = parsePaginationParams(rawQuery);
      const result = await service.getLocationsPage(query, params, sort);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 1-b. 一括取得 (GET /by-ids?ids=A,B)。一覧と同じ形・状態は問わない。/:id より前に置く(同じ認可の一覧と同じ扱い)
locationsRouter.get(
  "/by-ids",
  describeApiRoute({
    summary: "ロケーションマスタ一括取得(ロケーションID指定・状態は問わない)",
    tags: ["locations"],
    query: locationIdsQuerySchema,
    responses: {
      200: { description: "指定したロケーションの配列(一覧と同じ形。存在しないIDは含まれない。ids 未指定・空は [])", schema: locationByIdsResponseSchema },
      400: { description: "ids が200件を超える" },
    },
    responseSchema: locationByIdsResponseSchema,
  }),
  async (c) => {
    try {
      const ids = parseIdsParam(c.req.query("ids"));
      const { service } = assemble(c);
      const result = await service.getByIds(ids);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 2. 個別登録 (POST)
locationsRouter.post(
  "/register",
  describeMutationRoute({
    permission: permission.create,
    summary: "ロケーションマスタ個別登録",
    tags: ["locations"],
    json: registerLocationSchema,
    successDescription: "登録成功",
    successSchema: registerLocationResponseSchema,
  }),
  vValidator("json", registerLocationSchema, validationHook()),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const { service } = assemble(c);
      const result = await service.registerLocation(body);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 3. 更新 (PUT)
locationsRouter.put(
  "/:id",
  describeMutationRoute({
    permission: permission.update,
    summary: "ロケーションマスタ更新",
    tags: ["locations"],
    json: updateLocationSchema,
    successDescription: "更新成功",
    successSchema: successMessageResponseSchema,
  }),
  vValidator("param", IdParamSchema, validationHook()),
  vValidator("json", updateLocationSchema, validationHook()),
  async (c) => {
    try {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const { service } = assemble(c);
      const result = await service.updateLocation(id, body);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 3.5 無効化 (POST /:id/suspend)
locationsRouter.post(
  "/:id/suspend",
  describeMutationRoute({
    permission: permission.delete,
    summary: "ロケーションマスタ無効化",
    tags: ["locations"],
    successDescription: "無効化成功",
    successSchema: successMessageResponseSchema,
  }),
  vValidator("param", IdParamSchema, validationHook()),
  async (c) => {
    try {
      const { id } = c.req.valid("param");
      const { service } = assemble(c);
      const result = await service.suspendLocation(id);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 4. 削除 (DELETE)
locationsRouter.delete(
  "/:id",
  describeDeleteRoute({
    permission: permission.delete,
    summary: "ロケーションマスタ削除",
    tags: ["locations"],
    successDescription: "削除成功",
    successSchema: successMessageResponseSchema,
  }),
  vValidator("param", IdParamSchema, validationHook()),
  async (c) => {
    try {
      const { id } = c.req.valid("param");
      const { service } = assemble(c);
      const result = await service.deleteLocation(id);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 5. CSVダウンロード (GET)
locationsRouter.get(
  "/csv-download",
  describeCsvDownloadRoute({ summary: "ロケーションマスタCSVダウンロード", tags: ["locations"] }),
  vValidator("query", getLocationsQuerySchema, validationHook()),
  async (c) => {
  try {
    const query = c.req.valid("query");
    const { service } = assemble(c);
    const csvContent = await service.downloadCsv(query);
    return c.body(csvContent, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="locations_export.csv"`,
    });
  } catch (e) {
    return respondError(c, e);
  }
});

// 6. CSVインポート (POST)
locationsRouter.post(
  "/bulk-register",
  describeCsvImportRoute({
    permission: permission.create,
    summary: "ロケーションマスタCSVインポート",
    tags: ["locations"],
    successDescription: "同期成功",
    successSchema: successMessageResponseSchema,
    errors: [{ status: 400, description: "ファイル未添付" }],
  }),
  async (c) => {
  try {
    const formData = await c.req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return c.json({ success: false, message: "ファイルがありません" }, 400);
    }

    const text = await file.text();
    const { service } = assemble(c);
    const result = await service.bulkRegisterCsv(text);
    return c.json(result);
  } catch (e) {
    return respondError(c, e);
  }
});

export { locationsRouter };
