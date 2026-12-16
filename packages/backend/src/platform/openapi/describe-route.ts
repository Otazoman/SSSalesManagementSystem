import { describeRoute } from "hono-openapi";
import type { Context, MiddlewareHandler, Next } from "hono";
import type { Env } from "../../types/env";
import {
  requireScreenPermission,
  screenPermissionList,
  isDynamicScreenPermission,
  type ScreenPermission,
  type ScreenPermissionRequirement,
  type ScreenPermissionSpec,
} from "../auth/screen-permission";
import { SCREEN_MASTER } from "../../constants/screens";
import { toJsonSchema } from "@valibot/to-json-schema";
import * as v from "valibot";
import type { BaseSchema, BaseIssue } from "valibot";

type AnySchema = BaseSchema<unknown, unknown, BaseIssue<unknown>>;

// 既存スキーマの大半はv.transform()(trim・大文字化等)を含んでおり、これらはJSON Schemaで表現不能なため、
// デフォルトの"throw"のままだとdescribeApiRoute呼び出し自体がエラーになる。ドキュメント生成はベストエフォートで
// 十分なため、変換不能なactionは無視して残りの構造(型・必須項目等)だけを出力する。
const TO_JSON_SCHEMA_CONFIG = { errorMode: "ignore" as const };

/** `{ success, message }`形状のレスポンス(登録・更新・削除系エンドポイントの大半で使われる共通形状) */
export const successMessageSchema = v.object({
  success: v.boolean(),
  message: v.string(),
});

interface ResponseDoc {
  description: string;
  /** 既存のvalibotスキーマ、またはレスポンス形状を表すためだけに追加したスキーマ */
  schema?: AnySchema;
}

interface DescribeApiRouteOptions {
  summary: string;
  tags: string[];
  /**
   * 成功時(2xx・JSON)の応答の形(既存のvalibotスキーマ)。ドキュメントには載せず、
   * ENABLE_RESPONSE_VALIDATION="true"(開発・テスト)の時だけ、実行の後に応答を検査する(responseValidation)。
   * 無い時は検査しない。
   */
  responseSchema?: AnySchema;
  /** 既存の`vValidator("json", schema)`と同じスキーマをそのまま渡す(バリデーションロジック自体は変更しない) */
  json?: AnySchema;
  /** 既存の`vValidator("form", schema)`と同じスキーマをそのまま渡す(multipart/form-data) */
  form?: AnySchema;
  /** 既存の`vValidator("query", schema)`と同じスキーマをそのまま渡す */
  query?: AnySchema;
  responses: Record<number, ResponseDoc>;
  /**
   * TSK-008: この API に必要な画面の権限(screenPermissions(...) の値)。指定すると、
   * (1) 実行の時にその権限を確かめ(ログインしていなければ 401、権限が無ければ 403)、
   * (2) ドキュメントに必要な権限と 401・403 の応答を載せる。確認とドキュメントを同じ宣言から作るため、API ごとに個別の確認は書かない。
   * 配列を渡すと、どれか1つの権限があれば可(複数の画面から使う操作)。
   * { resolve, description } を渡すと、リクエストの中身で必要な権限を決める(段階9。本文・パスで画面が変わる API)
   */
  permission?: ScreenPermissionSpec;
}

/**
 * TSK-019 段階C: 応答の形を shared の定義(valibot)で検査する。開発・テスト専用。
 * ENABLE_RESPONSE_VALIDATION が "true" の時だけ、ハンドラーの後で成功(2xx)の JSON 応答を検査し、
 * 一致しなければ 500 を返す(問題の内容は応答の issues と console.error に出す)。
 * "true" 以外(Staging・本番を含む)では next() を呼ぶだけで、応答の本文には一切触れない。
 */
function responseValidation(schema: AnySchema): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    if (c.env.ENABLE_RESPONSE_VALIDATION !== "true") return next();
    await next();
    if (!c.res.ok) return;
    const issues = await responseIssues(c, schema);
    if (!issues) return;
    console.error(`[応答の検査] ${c.req.method} ${c.req.path} の応答が仕様と一致しません`, issues);
    c.res = c.json({ success: false, message: "応答の形が仕様と一致しません(開発環境の検査)", issues }, 500);
  };
}

/** 応答の本文を検査する。一致すれば undefined、一致しなければ問題の一覧を返す */
async function responseIssues(c: Context, schema: AnySchema): Promise<{ path: string; message: string }[] | undefined> {
  if (!c.res.headers.get("Content-Type")?.includes("application/json")) {
    return [{ path: "", message: "応答が JSON ではありません" }];
  }
  let body: unknown;
  try {
    body = await c.res.clone().json();
  } catch {
    return [{ path: "", message: "応答の JSON が読めません" }];
  }
  const parsed = v.safeParse(schema, body);
  if (parsed.success) return undefined;
  return parsed.issues.map((issue) => ({
    path: issue.path?.map((p) => String(p.key)).join(".") ?? "",
    message: issue.message,
  }));
}

/** 複数のミドルウェアを、順に実行する1つのミドルウェアにまとめる(権限の確認 → 応答の検査 → ハンドラー) */
function chainMiddleware(list: MiddlewareHandler<{ Bindings: Env }>[]): MiddlewareHandler<{ Bindings: Env }> {
  return (c, next: Next) => {
    const run = (i: number): Promise<Response | void> =>
      i === list.length ? next() : Promise.resolve(list[i](c, () => run(i + 1).then(() => undefined)));
    return run(0);
  };
}

const ACTION_LABEL = { create: "登録", read: "参照", update: "更新", delete: "削除" } as const;

function screenPermissionLabel(permission: ScreenPermission): string {
  const screenName = SCREEN_MASTER.find((s) => s.resource === permission.resource)?.name ?? permission.resource;
  return `${screenName}の${ACTION_LABEL[permission.action]}(${permission.resource}:${permission.action})`;
}

/**
 * ドキュメントに載せる、必要な画面の権限の説明(例: 「必要な画面の権限: 受注管理の登録(sales_orders:create)」)。
 * 複数の時は「必要な画面の権限(どれか1つ): A・B」
 */
export function describeScreenPermission(permission: ScreenPermissionSpec): string {
  if (isDynamicScreenPermission(permission)) return `必要な画面の権限: ${permission.description}`;
  const list = screenPermissionList(permission);
  if (list.length === 1) return `必要な画面の権限: ${screenPermissionLabel(list[0])}`;
  return `必要な画面の権限(どれか1つ): ${list.map(screenPermissionLabel).join("・")}`;
}

/**
 * 既存のvalibotスキーマ(vValidatorへ渡しているものと同一)からOpenAPIドキュメントを組み立てる。
 * vValidator自体は置き換えない(実行時のバリデーション挙動は一切変更しない、追加のみ)。
 * resolver()経由の自動解決はresponsesにしか効かないため(hono-openapiの実装上の制約)、
 * requestBody/parametersも含めtoJsonSchema()で自前解決したプレーンなJSON Schemaを渡す。
 */
export function describeApiRoute(opts: DescribeApiRouteOptions) {
  const responses: Record<string, unknown> = {};
  const responseDocs: Record<number, ResponseDoc> = { ...opts.responses };
  if (opts.permission) {
    const permissionText = describeScreenPermission(opts.permission);
    responseDocs[401] ??= { description: "未ログイン" };
    responseDocs[403] = { description: `権限が無い(${permissionText})` };
  }
  for (const [status, doc] of Object.entries(responseDocs)) {
    responses[status] = {
      description: doc.description,
      ...(doc.schema
        ? { content: { "application/json": { schema: toJsonSchema(doc.schema, TO_JSON_SCHEMA_CONFIG) } } }
        : {}),
    };
  }

  const spec: Record<string, unknown> = {
    summary: opts.summary,
    tags: opts.tags,
    responses,
    ...(opts.permission ? { description: describeScreenPermission(opts.permission) } : {}),
  };

  if (opts.json) {
    spec.requestBody = {
      required: true,
      content: { "application/json": { schema: toJsonSchema(opts.json, TO_JSON_SCHEMA_CONFIG) } },
    };
  }

  if (opts.form) {
    spec.requestBody = {
      required: true,
      content: {
        "multipart/form-data": { schema: toJsonSchema(opts.form, TO_JSON_SCHEMA_CONFIG) },
      },
    };
  }

  if (opts.query) {
    const querySchema = toJsonSchema(opts.query, TO_JSON_SCHEMA_CONFIG) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    const required = querySchema.required ?? [];
    spec.parameters = Object.entries(querySchema.properties ?? {}).map(
      ([name, propSchema]) => ({
        name,
        in: "query",
        required: required.includes(name),
        schema: propSchema,
      }),
    );
  }

  const documentation = describeRoute(spec);
  const middlewares: MiddlewareHandler<{ Bindings: Env }>[] = [];
  if (opts.permission) middlewares.push(requireScreenPermission(opts.permission));
  if (opts.responseSchema) middlewares.push(responseValidation(opts.responseSchema));
  if (middlewares.length === 0) return documentation;
  // TSK-008: 権限を確かめるミドルウェアに、ドキュメントの印(hono-openapi が処理を見分けるシンボル)を写す。
  // こうすると、1つの宣言でドキュメントと権限の確認の両方になる(describeRoute 自体は実行の時に何もしない)
  const middleware = middlewares.length === 1 ? middlewares[0] : chainMiddleware(middlewares);
  return Object.assign(middleware, documentation);
}

export interface ErrorResponseDoc {
  status: number;
  description: string;
}

/**
 * 一覧取得系(GET /)向けプリセット。Backend 2-4で全一覧APIに共通導入したページネーション仕様
 * (page/limit未指定時は配列、指定時のみ{data,pagination}形式)の説明文を毎回書かずに済むようにする。
 */
export function describeListRoute(opts: {
  summary: string;
  tags: string[];
  query?: AnySchema;
  /** 一覧の中身の説明(例: "単位マスタ")。省略可 */
  itemDescription?: string;
  /** 応答の形(既存のvalibotスキーマ)。省略時は応答の形を載せない(従来どおり) */
  responseSchema?: AnySchema;
}) {
  const prefix = opts.itemDescription ? `${opts.itemDescription}の一覧。` : "";
  return describeApiRoute({
    summary: opts.summary,
    tags: opts.tags,
    query: opts.query,
    responseSchema: opts.responseSchema,
    responses: {
      200: {
        description: `${prefix}page/limitクエリパラメータ未指定時は配列をそのまま返す。指定時のみ{data,pagination}形式で返す(後方互換)。`,
        schema: opts.responseSchema,
      },
    },
  });
}

/**
 * 登録・更新系(POST/PUT)向けプリセット。`{success, message}`形状の成功・エラーレスポンスが
 * 大半のfeatureで共通のため、その組み立てを省略できるようにする。
 */
export function describeMutationRoute(opts: {
  summary: string;
  tags: string[];
  json?: AnySchema;
  successDescription?: string;
  /** 成功時の応答の形。省略時は {success, message}(successMessageSchema)。明示した時だけ開発・テストで検査する */
  successSchema?: AnySchema;
  errors?: ErrorResponseDoc[];
  /** TSK-008: describeApiRoute の permission と同じ(必要な画面の権限) */
  permission?: ScreenPermissionRequirement;
}) {
  const responses: Record<number, ResponseDoc> = {
    200: { description: opts.successDescription ?? "処理成功", schema: opts.successSchema ?? successMessageSchema },
  };
  for (const err of opts.errors ?? []) {
    responses[err.status] = { description: err.description, schema: successMessageSchema };
  }
  return describeApiRoute({
    summary: opts.summary,
    tags: opts.tags,
    json: opts.json,
    responses,
    permission: opts.permission,
    responseSchema: opts.successSchema,
  });
}

/** 削除系(DELETE)向けプリセット。jsonボディを取らない点のみ`describeMutationRoute`と異なる。 */
export function describeDeleteRoute(opts: {
  summary: string;
  tags: string[];
  successDescription?: string;
  /** 成功時の応答の形。省略時は {success, message}。明示した時だけ開発・テストで検査する */
  successSchema?: AnySchema;
  errors?: ErrorResponseDoc[];
  /** TSK-008: describeApiRoute の permission と同じ(必要な画面の権限) */
  permission?: ScreenPermissionRequirement;
}) {
  return describeMutationRoute({ ...opts, json: undefined });
}

/** CSVダウンロード系(GET、`text/csv`を返す)向けプリセット。 */
export function describeCsvDownloadRoute(opts: {
  summary: string;
  tags: string[];
  /** PERF-14: 一覧と同じ検索条件(describeListRoute の query と同じ。既存の vValidator と同じスキーマ) */
  query?: AnySchema;
}) {
  return describeApiRoute({
    summary: opts.summary,
    tags: opts.tags,
    query: opts.query,
    responses: {
      200: { description: "BOM付きCSVファイル(text/csv)" },
    },
  });
}

/**
 * PERF-12: 条件に合う全件を選択(select-all)向けプリセット。応答は { items }(一覧と同じ項目)。
 * 件数が上限(BULK_SELECT_MAX)を超えると 400 で、条件を絞るよう求める。
 */
export function describeBulkSelectRoute(opts: {
  summary: string;
  tags: string[];
  /** 一覧と同じ検索条件(describeListRoute の query と同じ。既存の vValidator と同じスキーマ) */
  query?: AnySchema;
  /** 一覧の中身の説明(例: "発注")。省略可 */
  itemDescription?: string;
}) {
  const prefix = opts.itemDescription ? `${opts.itemDescription}の全件。` : "";
  return describeApiRoute({
    summary: opts.summary,
    tags: opts.tags,
    query: opts.query,
    responses: {
      200: { description: `${prefix}{ items } の形で返す。一覧と同じ検索条件で絞り、page/limit/sort は無視する。` },
      400: { description: "条件に合う件数が上限(1,000 件)を超えた。条件を絞るよう求める" },
    },
  });
}

/**
 * CSVインポート系(POST、`multipart/form-data`)向けプリセット。
 * ファイルアップロードのためrequestBodyのスキーマ化はせず概要のみ記載する。
 */
export function describeCsvImportRoute(opts: {
  summary: string;
  tags: string[];
  successDescription?: string;
  /** 成功時の応答の形。省略時は {success, message}。明示した時だけ開発・テストで検査する */
  successSchema?: AnySchema;
  errors?: ErrorResponseDoc[];
  /** TSK-008: describeApiRoute の permission と同じ(必要な画面の権限) */
  permission?: ScreenPermissionRequirement;
}) {
  const responses: Record<number, ResponseDoc> = {
    200: {
      description: opts.successDescription ?? "インポート成功",
      schema: opts.successSchema ?? successMessageSchema,
    },
  };
  for (const err of opts.errors ?? []) {
    responses[err.status] = { description: err.description, schema: successMessageSchema };
  }
  return describeApiRoute({
    summary: opts.summary,
    tags: opts.tags,
    responses,
    permission: opts.permission,
    responseSchema: opts.successSchema,
  });
}
