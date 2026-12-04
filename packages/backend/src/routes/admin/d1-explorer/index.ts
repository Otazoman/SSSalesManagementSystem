import { Hono } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { D1ExplorerService } from "./d1-explorer.service";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { describeApiRoute } from "../../../platform/openapi/describe-route";
import {
  D1RowQuerySchema,
  D1TableQuerySchema,
  DeleteD1RowPayloadSchema,
  ListD1RowsQuerySchema,
  ListD1TablesQuerySchema,
  UpdateD1RowPayloadSchema,
} from "./d1-explorer.schema";
import { createRequestScope } from "../../../platform/http/request-scope";
import { createDb } from "../../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import type { AppContext } from "../../../platform/http/app-context";
import {
  d1ColumnListResponseSchema,
  d1CountResponseSchema,
  d1DatabaseListResponseSchema,
  d1RowResponseSchema,
  d1RowWriteResponseSchema,
  d1RowsResponseSchema,
  d1TableListResponseSchema,
  d1UsageResponseSchema,
} from "shared/admin/d1-explorer";

const d1ExplorerRouter = new Hono<{ Bindings: Env }>();

d1ExplorerRouter.onError((err, c) => respondError(c, err));

function getService(c: AppContext) {
  return new D1ExplorerService(createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))));
}

// ==========================================
// Item13-b: D1参照・編集。DDL(テーブル・列の追加削除)のエンドポイントは意図的に持たない
// ==========================================
// REQ-001: DB ごとの大きさと総容量
d1ExplorerRouter.get(
  "/usage",
  describeApiRoute({
    summary: "D1参照: DBごとの使用容量と総容量",
    tags: ["d1-explorer"],
    responseSchema: d1UsageResponseSchema,
    responses: {
      200: { description: "DBごとの大きさ(バイト)と総容量(共有しているDBは1回だけ数える)", schema: d1UsageResponseSchema },
    },
  }),
  async (c) => c.json(await getService(c).getUsage(c.env)),
);

d1ExplorerRouter.get(
  "/databases",
  describeApiRoute({
    summary: "D1参照: 閲覧可能なDB一覧",
    tags: ["d1-explorer"],
    responseSchema: d1DatabaseListResponseSchema,
    responses: {
      200: { description: "閲覧可能なD1データベース(バインディングが存在するもののみ)", schema: d1DatabaseListResponseSchema },
    },
  }),
  async (c) => c.json(getService(c).listDatabases(c.env)),
);

d1ExplorerRouter.get(
  "/tables",
  describeApiRoute({
    summary: "D1参照: テーブル一覧",
    tags: ["d1-explorer"],
    query: ListD1TablesQuerySchema,
    responseSchema: d1TableListResponseSchema,
    responses: {
      200: { description: "テーブル・ビュー一覧(sqlite_*/_cf_*の内部テーブルは除く)", schema: d1TableListResponseSchema },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(ListD1TablesQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).listTables(parsed.output));
  },
);

d1ExplorerRouter.get(
  "/schema",
  describeApiRoute({
    summary: "D1参照: テーブルの列定義",
    tags: ["d1-explorer"],
    query: D1TableQuerySchema,
    responseSchema: d1ColumnListResponseSchema,
    responses: {
      200: { description: "列名・型・NOT NULL・主キー・マスク対象かどうか", schema: d1ColumnListResponseSchema },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(D1TableQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).getTableSchema(parsed.output));
  },
);

d1ExplorerRouter.get(
  "/rows",
  describeApiRoute({
    summary: "D1参照: テーブルの行(ページング、最大50行/ページ)",
    tags: ["d1-explorer"],
    query: ListD1RowsQuerySchema,
    responseSchema: d1RowsResponseSchema,
    responses: {
      200: {
        description: "{columns, rows, page, pageSize, hasMore}。パスワード/トークン等の列は値をマスクする",
        schema: d1RowsResponseSchema,
      },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(ListD1RowsQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).listRows(parsed.output));
  },
);

d1ExplorerRouter.get(
  "/count",
  describeApiRoute({
    summary: "D1参照: テーブルの件数(全行スキャンのため明示操作でのみ使用)",
    tags: ["d1-explorer"],
    query: D1TableQuerySchema,
    responseSchema: d1CountResponseSchema,
    responses: { 200: { description: "{total}", schema: d1CountResponseSchema } },
  }),
  async (c) => {
    const parsed = v.safeParse(D1TableQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).countRows(parsed.output));
  },
);

d1ExplorerRouter.get(
  "/row",
  describeApiRoute({
    summary: "D1編集: 対象1行の取得(主キー指定)",
    tags: ["d1-explorer"],
    query: D1RowQuerySchema,
    responseSchema: d1RowResponseSchema,
    responses: {
      200: { description: "{row, columns}。機密列は伏せ字、長文の切り詰めなし", schema: d1RowResponseSchema },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(D1RowQuerySchema, c.req.query());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).getRow(parsed.output));
  },
);

d1ExplorerRouter.post(
  "/rows/update",
  describeApiRoute({
    summary: "D1編集: 主キー指定の1行を更新(メインDBのみ)",
    tags: ["d1-explorer"],
    json: UpdateD1RowPayloadSchema,
    responseSchema: d1RowWriteResponseSchema,
    responses: {
      200: { description: "{success, changes}", schema: d1RowWriteResponseSchema },
      400: { description: "検証エラー・変更不可" },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(UpdateD1RowPayloadSchema, await c.req.json());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).updateRow(parsed.output));
  },
);

d1ExplorerRouter.post(
  "/rows/delete",
  describeApiRoute({
    summary: "D1編集: 主キー指定の1行を削除(メインDBのみ、テーブル名の再入力が必要)",
    tags: ["d1-explorer"],
    json: DeleteD1RowPayloadSchema,
    responseSchema: d1RowWriteResponseSchema,
    responses: {
      200: { description: "{success, changes}", schema: d1RowWriteResponseSchema },
      400: { description: "検証エラー・変更不可" },
    },
  }),
  async (c) => {
    const parsed = v.safeParse(DeleteD1RowPayloadSchema, await c.req.json());
    if (!parsed.success) return respondValidationError(c, parsed.issues);
    return c.json(await getService(c).deleteRow(parsed.output));
  },
);

export { d1ExplorerRouter };
