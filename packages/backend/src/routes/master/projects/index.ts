import { Hono } from "hono";
import { vValidator } from "@hono/valibot-validator";
import { Env } from "../../../types/env";
import { ProjectsRepository } from "./projects.repository";
import { ProjectsService } from "./projects.service";
import { respondError, validationHook } from "../../../platform/http/error-handler";
import { parsePaginationParams } from "../../../platform/http/pagination";
import {
  describeListRoute,
  describeMutationRoute,
  describeDeleteRoute,
  describeCsvDownloadRoute,
  describeCsvImportRoute,
} from "../../../platform/openapi/describe-route";
import {
  projectListQuerySchema,
  registerProjectBodySchema,
  updateProjectBodySchema,
  projectListResponseSchema,
  registerProjectResponseSchema,
  projectMutationResponseSchema,
  IdParamSchema,
} from "./projects.schema";
import { createRequestScope } from "../../../platform/http/request-scope";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import type { AppContext } from "../../../platform/http/app-context";
import { successMessageResponseSchema } from "shared/validation/success-message";

const projectsRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(master_projects)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("master_projects");

// 1リクエストごとに repo・scope を組み立て、service へコンストラクタで渡す(段階D)
function getService(c: AppContext) {
  const repo = new ProjectsRepository(c.env.DB);
  const scope = createRequestScope(c, () => repo.getFallbackOperatorId(c));
  return new ProjectsService(repo, scope);
}

// 1. 一覧取得
projectsRouter.get(
  "/",
  describeListRoute({
    summary: "プロジェクトマスタ一覧取得",
    tags: ["projects"],
    query: projectListQuerySchema,
    itemDescription: "プロジェクトマスタ",
    responseSchema: projectListResponseSchema,
  }),
  vValidator("query", projectListQuerySchema, validationHook()),
  async (c) => {
    try {
      const query = c.req.valid("query");
      const service = getService(c);
      const rawQuery = c.req.query();
      const sort = { sortBy: query.sortBy, sortOrder: query.sortOrder };
      if (rawQuery.page === undefined && rawQuery.limit === undefined) {
        const result = await service.getProjects(query, sort);
        return c.json(result);
      }
      const params = parsePaginationParams(rawQuery);
      const result = await service.getProjectsPage(query, params, sort);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 2. 個別登録
projectsRouter.post(
  "/register",
  describeMutationRoute({
    permission: permission.create,
    summary: "プロジェクトマスタ個別登録",
    tags: ["projects"],
    json: registerProjectBodySchema,
    successDescription: "登録成功",
    successSchema: registerProjectResponseSchema,
  }),
  vValidator("json", registerProjectBodySchema, validationHook()),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const service = getService(c);
      const result = await service.registerProject(body);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 3. 更新
projectsRouter.put(
  "/:id",
  describeMutationRoute({
    permission: permission.update,
    summary: "プロジェクトマスタ更新",
    tags: ["projects"],
    json: updateProjectBodySchema,
    successDescription: "更新成功",
    successSchema: projectMutationResponseSchema,
  }),
  vValidator("param", IdParamSchema, validationHook()),
  vValidator("json", updateProjectBodySchema, validationHook()),
  async (c) => {
    try {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const service = getService(c);
      const result = await service.updateProject(id, body);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 4. 無効化
projectsRouter.post(
  "/:id/suspend",
  describeMutationRoute({
    permission: permission.delete,
    summary: "プロジェクトマスタ無効化",
    tags: ["projects"],
    successDescription: "無効化成功",
    successSchema: projectMutationResponseSchema,
  }),
  vValidator("param", IdParamSchema, validationHook()),
  async (c) => {
    try {
      const { id } = c.req.valid("param");
      const service = getService(c);
      const result = await service.suspendProject(id);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 5. 削除
projectsRouter.delete(
  "/:id",
  describeDeleteRoute({
    permission: permission.delete,
    summary: "プロジェクトマスタ削除",
    tags: ["projects"],
    successDescription: "削除成功",
    successSchema: successMessageResponseSchema,
  }),
  vValidator("param", IdParamSchema, validationHook()),
  async (c) => {
    try {
      const { id } = c.req.valid("param");
      const service = getService(c);
      const result = await service.deleteProject(id);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 6. CSVダウンロード
projectsRouter.get(
  "/csv-download",
  describeCsvDownloadRoute({ summary: "プロジェクトマスタCSVダウンロード", tags: ["projects"] }),
  vValidator("query", projectListQuerySchema, validationHook()),
  async (c) => {
    try {
      const query = c.req.valid("query");
      const service = getService(c);
      const csvContent = await service.downloadCsv(query);
      return c.body(csvContent, 200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="projects_export.csv"`,
      });
    } catch (e) {
      return respondError(c, e);
    }
  },
);

// 7. CSVインポート
projectsRouter.post(
  "/bulk-register",
  describeCsvImportRoute({
    permission: permission.create,
    summary: "プロジェクトマスタCSVインポート",
    tags: ["projects"],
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
      const service = getService(c);
      const result = await service.bulkRegisterCsv(text);
      return c.json(result);
    } catch (e) {
      return respondError(c, e);
    }
  },
);

export { projectsRouter };
