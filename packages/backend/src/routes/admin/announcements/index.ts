import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { AnnouncementsService } from "./announcements.service";
import { AnnouncementPayloadSchema, AnnouncementPreviewSchema } from "./announcements.schema";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { createRequestScope } from "../../../platform/http/request-scope";
import { createDb } from "../../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import type { AppContext } from "../../../platform/http/app-context";
import {
  announcementDeleteResponseSchema,
  announcementListResponseSchema,
  announcementPreviewResponseSchema,
  announcementResponseItemSchema,
} from "shared/admin/announcements";

const announcementsRouter = new Hono<{ Bindings: Env }>();

announcementsRouter.onError((err, c) => respondError(c, err));

function getService(c: AppContext) {
  const scope = createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)));
  return new AnnouncementsService(scope);
}

// ダッシュボード用(全ユーザーが参照する): 公開中・掲載期間内のお知らせ
announcementsRouter.get(
  "/active",
  describeApiRoute({
    summary: "システムからのお知らせ(公開中・掲載期間内)",
    tags: ["announcements"],
    responseSchema: announcementListResponseSchema,
    responses: { 200: { description: "重要なものを先頭に、掲載日の新しい順", schema: announcementListResponseSchema } },
  }),
  async (c) => c.json(await getService(c).listActive(c.env)),
);

// 管理画面用: 下書き・期限切れを含む全件
announcementsRouter.get(
  "/",
  describeApiRoute({
    summary: "システムからのお知らせ一覧(管理画面用、全件)",
    tags: ["announcements"],
    responseSchema: announcementListResponseSchema,
    responses: { 200: { description: "掲載日の新しい順", schema: announcementListResponseSchema } },
  }),
  async (c) => c.json(await getService(c).listAll(c.env)),
);

// 入力中のHTMLが、実際にどう表示されるか(無害化後)を返す。編集画面のプレビュー用でDBには保存しない
announcementsRouter.post(
  "/preview",
  describeApiRoute({
    summary: "お知らせ本文(HTML)のプレビュー(無害化後のHTMLを返す)",
    tags: ["announcements"],
    json: AnnouncementPreviewSchema,
    responseSchema: announcementPreviewResponseSchema,
    responses: {
      200: { description: "{html}: 実際に表示されるHTML", schema: announcementPreviewResponseSchema },
      400: { description: "入力不正" },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(AnnouncementPreviewSchema, await c.req.json());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(getService(c).preview(parsed.output.body));
  },
);

announcementsRouter.post(
  "/register",
  describeApiRoute({
    summary: "システムからのお知らせの登録",
    tags: ["announcements"],
    json: AnnouncementPayloadSchema,
    responseSchema: announcementResponseItemSchema,
    responses: {
      200: { description: "登録したお知らせ", schema: announcementResponseItemSchema },
      400: { description: "入力不正" },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(AnnouncementPayloadSchema, await c.req.json());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).create(parsed.output));
  },
);

announcementsRouter.put(
  "/:id",
  describeApiRoute({
    summary: "システムからのお知らせの更新",
    tags: ["announcements"],
    json: AnnouncementPayloadSchema,
    responseSchema: announcementResponseItemSchema,
    responses: {
      200: { description: "更新後のお知らせ", schema: announcementResponseItemSchema },
      404: { description: "存在しない" },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(AnnouncementPayloadSchema, await c.req.json());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).update(c.req.param("id"), parsed.output));
  },
);

announcementsRouter.delete(
  "/:id",
  describeApiRoute({
    summary: "システムからのお知らせの削除",
    tags: ["announcements"],
    responseSchema: announcementDeleteResponseSchema,
    responses: {
      200: { description: "削除成功", schema: announcementDeleteResponseSchema },
      404: { description: "存在しない" },
    },
  }),
  async (c) => c.json(await getService(c).remove(c.req.param("id"))),
);

export { announcementsRouter };
