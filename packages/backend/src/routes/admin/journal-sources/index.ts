import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { createRequestScope } from "../../../platform/http/request-scope";
import { createDb } from "../../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import type { AppContext } from "../../../platform/http/app-context";
import { JournalSourcesService } from "./journal-sources.service";
import {
  listJournalSourcesQuerySchema,
  postJournalSourceSchema,
} from "./journal-sources.schema";
import { respondError } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import { screenPermissions } from "../../../platform/auth/screen-permission";
import {
  journalSourceListResponseSchema,
  journalSourcePostResponseSchema,
  journalSourcePreviewResponseSchema,
} from "shared/admin/journal-sources";

const journalSourcesRouter = new Hono<{ Bindings: Env }>();

// TSK-008: 書き込みの API は画面(accounting_journal)の権限をサーバーでも確かめる(docs/architecture/backend.md の「業務 API の権限」)
const permission = screenPermissions("accounting_journal");

function getService(c: AppContext) {
  const scope = createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)));
  return new JournalSourcesService(scope);
}

journalSourcesRouter.onError((err, c) => respondError(c, err));

// 未転記の伝票の一覧(種別ごと。日付・取引先で絞り込み)
journalSourcesRouter.get(
  "/",
  describeApiRoute({
    summary: "仕訳にしていない伝票の一覧(前払・前受・売上・仕入・入金・支払)",
    tags: ["journal-sources"],
    query: listJournalSourcesQuerySchema,
    responseSchema: journalSourceListResponseSchema,
    responses: { 200: { description: "未転記の伝票の配列", schema: journalSourceListResponseSchema }, 400: { description: "入力不備" } },
  }),
  async (c) => {
    const query = v.parse(listJournalSourcesQuerySchema, c.req.query());
    return c.json(await getService(c).listUnposted(query));
  },
);

// 選んだ1件の伝票の仕訳の内容(借方・貸方の組)を確認する。保存はしない
journalSourcesRouter.post(
  "/preview",
  describeApiRoute({
    summary: "選んだ伝票の仕訳の内容を確認する(保存しない)",
    tags: ["journal-sources"],
    json: postJournalSourceSchema,
    responseSchema: journalSourcePreviewResponseSchema,
    responses: {
      200: { description: "摘要・計上日と、借方・貸方の組の配列", schema: journalSourcePreviewResponseSchema },
      400: { description: "入力不備・仕訳にできない伝票・仕訳ルールが無効" },
      404: { description: "対象の伝票が見つからない" },
    },
  }),
  async (c) => {
    const body = v.parse(postJournalSourceSchema, await c.req.json());
    return c.json(await getService(c).preview(body));
  },
);

// 選んだ1件の伝票を仕訳にする(複数選択はフロントが1件ずつ呼ぶ)
journalSourcesRouter.post(
  "/post",
  describeApiRoute({
    permission: permission.update,
    summary: "選んだ伝票を仕訳にする(1件)",
    tags: ["journal-sources"],
    json: postJournalSourceSchema,
    responseSchema: journalSourcePostResponseSchema,
    responses: {
      200: { description: "転記の結果(成功/失敗いずれもレスポンス自体は200)", schema: journalSourcePostResponseSchema },
      400: { description: "入力不備・仕訳にできない伝票・仕訳ルールが無効" },
      404: { description: "対象の伝票が見つからない" },
    },
  }),
  async (c) => {
    const body = v.parse(postJournalSourceSchema, await c.req.json());
    return c.json(await getService(c).post(body));
  },
);

export { journalSourcesRouter };
