import { Hono } from "hono";
import * as v from "valibot";
import type { Env } from "../../../types/env";
import {
  MyPendingQuerySchema,
  ApproveRequestSchema,
  RemandRequestSchema,
  HistoryQuerySchema,
  BulkApproveRequestSchema,
  BulkRemandRequestSchema,
  CancelRequestSchema,
} from "./workflow-tasks.schema";
import { WorkflowTasksService } from "./workflow-tasks.service";
import { WorkflowTasksRepository, createWorkflowTasksDb } from "./workflow-tasks.repository";
import { respondError, respondValidationError } from "../../../platform/http/error-handler";
import { getSession } from "../../../platform/auth/get-session";
import { createRequestScope } from "../../../platform/http/request-scope";
import { createDb } from "../../../platform/db/create-db";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { parsePaginationParams } from "../../../platform/http/pagination";
import {
  describeApiRoute,
  describeBulkSelectRoute,
  describeListRoute,
  describeMutationRoute,
} from "../../../platform/openapi/describe-route";
import type { AppContext } from "../../../platform/http/app-context";

import {
  myPendingResponseSchema,
  workflowEditPathResponseSchema,
  workflowHistoryItemSchema,
  workflowHistoryListResponseSchema,
  workflowRequestStatusResponseSchema,
  workflowTaskApproveResponseSchema,
  workflowTaskBulkApproveResponseSchema,
  workflowTaskBulkRemandResponseSchema,
} from "shared/workflow/workflow-tasks";
import { successMessageResponseSchema } from "shared/validation/success-message";
const workflowTasksRouter = new Hono<{ Bindings: Env }>();

// 承認系(承認・差戻し・取下げ・一括)へ渡すリクエストの値。操作者はセッションの実ユーザーを優先する(従来の mail と同じ)
const requestScopeOf = (c: AppContext) =>
  createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)));

// PERF-02: 申請履歴(GET /history)の1ページの上限(他の一覧 API の上限 500 より小さくする)
const HISTORY_MAX_LIMIT = 50;

// BUG-013: 操作する人(承認者・申請者)は、ブラウザから送られた userId ではなく、ログイン情報
// (署名付きのセッション cookie)から決める。送られた userId は、API の形を変えないため受け取るが使わない。
async function getSessionUserId(c: AppContext): Promise<string | null> {
  const session = await getSession(c);
  return session?.userId ?? null;
}

function unauthorized(c: AppContext) {
  return c.json({ success: false, message: "ログイン情報が確認できません。再度ログインしてください" }, 401);
}

/** 自分が承認すべきタスク一覧の取得 */
workflowTasksRouter.get(
  "/my-pending",
  describeListRoute({
    summary: "自分が承認すべきタスク一覧取得",
    tags: ["workflow-tasks"],
    query: MyPendingQuerySchema,
    itemDescription: "承認待ちタスク",
    responseSchema: myPendingResponseSchema,
  }),
  async (c) => {
  try {
    const parseResult = v.safeParse(MyPendingQuerySchema, {
      userId: c.req.query("userId") || "",
    });

    if (!parseResult.success) {
      return respondValidationError(c, parseResult.issues);
    }

    const userId = await getSessionUserId(c);
    if (!userId) return unauthorized(c);

    const db = createWorkflowTasksDb(c.env.DB);
    const rawQuery = c.req.query();
    if (rawQuery.page === undefined && rawQuery.limit === undefined) {
      const tasks = await WorkflowTasksService.getMyPendingTasks(db, userId);
      return c.json(tasks);
    }
    const paginationParams = parsePaginationParams(rawQuery);
    const result = await WorkflowTasksService.getMyPendingTasksPage(
      db,
      userId,
      paginationParams,
    );
    return c.json(result);
  } catch (err) {
    return respondError(c, err, "タスク一覧の取得に失敗しました");
  }
});

/** PERF-12: 自分が承認すべきタスクの全件(条件に合う全件を選択するため。上限を超えたら 400) */
workflowTasksRouter.get(
  "/my-pending/select-all",
  describeBulkSelectRoute({
    summary: "自分が承認すべきタスクの全件取得(一括選択用)",
    tags: ["workflow-tasks"],
    query: MyPendingQuerySchema,
    itemDescription: "承認待ちタスク",
  }),
  async (c) => {
    try {
      const parseResult = v.safeParse(MyPendingQuerySchema, {
        userId: c.req.query("userId") || "",
      });
      if (!parseResult.success) {
        return respondValidationError(c, parseResult.issues);
      }

      const userId = await getSessionUserId(c);
      if (!userId) return unauthorized(c);

      const db = createWorkflowTasksDb(c.env.DB);
      const items = await WorkflowTasksService.getMyPendingTasksAll(db, userId);
      return c.json({ items });
    } catch (err) {
      return respondError(c, err, "タスク一覧の取得に失敗しました");
    }
  },
);

/** 承認処理 */
workflowTasksRouter.post(
  "/approve",
  describeMutationRoute({
    successSchema: workflowTaskApproveResponseSchema,
    summary: "ワークフロータスク承認処理",
    tags: ["workflow-tasks"],
    json: ApproveRequestSchema,
    successDescription: "承認成功",
  }),
  async (c) => {
  try {
    const rawBody = await c.req.json();
    const parseResult = v.safeParse(ApproveRequestSchema, rawBody);

    if (!parseResult.success) {
      return respondValidationError(c, parseResult.issues);
    }

    const userId = await getSessionUserId(c);
    if (!userId) return unauthorized(c);

    const db = createWorkflowTasksDb(c.env.DB);
    const result = await WorkflowTasksService.approveTask(requestScopeOf(c), db, {
      ...parseResult.output,
      userId,
    });
    return c.json(result);
  } catch (err) {
    return respondError(c, err, "承認処理に失敗しました");
  }
});

/** 差戻し処理 */
workflowTasksRouter.post(
  "/remand",
  describeMutationRoute({
    successSchema: successMessageResponseSchema,
    summary: "ワークフロータスク差戻し処理",
    tags: ["workflow-tasks"],
    json: RemandRequestSchema,
    successDescription: "差戻し成功",
  }),
  async (c) => {
  try {
    const rawBody = await c.req.json();
    const parseResult = v.safeParse(RemandRequestSchema, rawBody);

    if (!parseResult.success) {
      return respondValidationError(c, parseResult.issues);
    }

    const userId = await getSessionUserId(c);
    if (!userId) return unauthorized(c);

    const db = createWorkflowTasksDb(c.env.DB);
    const result = await WorkflowTasksService.remandTask(requestScopeOf(c), db, {
      ...parseResult.output,
      userId,
    });
    return c.json(result);
  } catch (err) {
    return respondError(c, err, "差戻し処理に失敗しました");
  }
});

/** 過去の承認・差戻し履歴一覧を取得 */
workflowTasksRouter.get(
  "/history",
  describeListRoute({
    summary: "承認・差戻し履歴一覧取得",
    tags: ["workflow-tasks"],
    query: HistoryQuerySchema,
    itemDescription: "承認・差戻し履歴(進捗ステップ込み)",
    responseSchema: workflowHistoryListResponseSchema,
  }),
  async (c) => {
  try {
    const parseResult = v.safeParse(HistoryQuerySchema, {
      userId: c.req.query("userId") || "",
      status: c.req.query("status") || "",
      applicantId: c.req.query("applicantId") || "",
      startDate: c.req.query("startDate") || "",
      endDate: c.req.query("endDate") || "",
    });

    if (!parseResult.success) {
      return respondValidationError(c, parseResult.issues);
    }

    const userId = await getSessionUserId(c);
    if (!userId) return unauthorized(c);
    const query = { ...parseResult.output, userId };

    const db = createWorkflowTasksDb(c.env.DB);
    // PERF-02: ページ指定なしの古い形({histories, isAdmin}。全件を組み立てて返す)は、呼ぶ画面が無いため廃止し、
    // 常にページ単位で返す。1ページの上限はこの API だけ 50 件(1ページ分の名前・プレビュー・承認の進み具合を
    // 組み立てる処理を、無料プランの CPU 時間・D1 の問い合わせ回数の上限に収めるため)
    const paginationParams = parsePaginationParams(c.req.query());
    paginationParams.limit = Math.min(paginationParams.limit, HISTORY_MAX_LIMIT);
    const result = await WorkflowTasksService.getHistoryPage(
      db,
      query,
      paginationParams,
    );
    return c.json(result);
  } catch (err) {
    return respondError(c, err, "履歴情報の取得に失敗しました");
  }
});

/** BUG-119: 申請履歴の行を開いた時の中身(プレビュー・承認の進み具合)。一覧には中身を付けない */
workflowTasksRouter.get(
  "/history/:logId/detail",
  describeApiRoute({
    summary: "申請履歴の1行の中身(プレビュー・承認の進み具合)",
    tags: ["workflow-tasks"],
    responseSchema: workflowHistoryItemSchema,
    responses: { 200: { description: "申請履歴の行(中身つき)", schema: workflowHistoryItemSchema }, 401: { description: "未ログイン" }, 404: { description: "見られる行に無い" } },
  }),
  async (c) => {
    try {
      const userId = await getSessionUserId(c);
      if (!userId) return unauthorized(c);
      const db = createWorkflowTasksDb(c.env.DB);
      const item = await WorkflowTasksService.getHistoryDetail(db, { userId, status: "", applicantId: "", startDate: "", endDate: "" }, c.req.param("logId"));
      return c.json(item);
    } catch (err) {
      return respondError(c, err, "申請履歴の中身の取得に失敗しました");
    }
  },
);

/** 一括承認処理 */
workflowTasksRouter.post(
  "/bulk-approve",
  describeMutationRoute({
    successSchema: workflowTaskBulkApproveResponseSchema,
    summary: "ワークフロータスク一括承認処理",
    tags: ["workflow-tasks"],
    json: BulkApproveRequestSchema,
    successDescription: "一括承認成功",
    errors: [{ status: 400, description: "処理対象が選択されていない" }],
  }),
  async (c) => {
  try {
    const rawBody = await c.req.json();
    const parseResult = v.safeParse(BulkApproveRequestSchema, rawBody);

    if (!parseResult.success) {
      return respondValidationError(c, parseResult.issues);
    }

    const userId = await getSessionUserId(c);
    if (!userId) return unauthorized(c);

    const db = createWorkflowTasksDb(c.env.DB);
    // 第1引数に c を渡すように修正
    const result = await WorkflowTasksService.bulkApprove(requestScopeOf(c), db, {
      ...parseResult.output,
      userId,
    });
    return c.json(result);
  } catch (err) {
    return respondError(c, err, "一括承認処理に失敗しました");
  }
});

/** 一括差戻し処理 */
workflowTasksRouter.post(
  "/bulk-remand",
  describeMutationRoute({
    successSchema: workflowTaskBulkRemandResponseSchema,
    summary: "ワークフロータスク一括差戻し処理",
    tags: ["workflow-tasks"],
    json: BulkRemandRequestSchema,
    successDescription: "一括差戻し成功",
    errors: [{ status: 400, description: "処理対象が選択されていない" }],
  }),
  async (c) => {
  try {
    const rawBody = await c.req.json();
    const parseResult = v.safeParse(BulkRemandRequestSchema, rawBody);

    if (!parseResult.success) {
      return respondValidationError(c, parseResult.issues);
    }

    const userId = await getSessionUserId(c);
    if (!userId) return unauthorized(c);

    const db = createWorkflowTasksDb(c.env.DB);
    const result = await WorkflowTasksService.bulkRemand(requestScopeOf(c), db, {
      ...parseResult.output,
      userId,
    });
    return c.json(result);
  } catch (err) {
    return respondError(c, err, "一括差戻し処理に失敗しました");
  }
});

/** 最新申請ステータスの確認 */
workflowTasksRouter.get(
  "/request-status/:targetId",
  describeApiRoute({
    summary: "最新申請ステータス確認",
    tags: ["workflow-tasks"],
    responseSchema: workflowRequestStatusResponseSchema,
    responses: { 200: { description: "申請有無・ステータス・種別・申請者ID", schema: workflowRequestStatusResponseSchema } },
  }),
  async (c) => {
  try {
    const targetId = c.req.param("targetId");
    // Item5: partners以外のtargetType(units/locations/partner-contacts等)にも対応するため、
    // クエリパラメータでtargetTypeを受け取れるようにする(既存呼び出し元は未指定のままなら
    // 従来通りmaster_partners扱いを維持、後方互換)
    const targetType = c.req.query("targetType") || "master_partners";
    const db = createWorkflowTasksDb(c.env.DB);

    const latestRequest =
      await WorkflowTasksRepository.getLatestMasterApprovalRequest(
        db,
        targetId,
        targetType,
      );

    if (!latestRequest) {
      return c.json({ hasRequest: false, status: null });
    }

    return c.json({
      hasRequest: true,
      requestId: latestRequest.id,
      status: latestRequest.status,
      requestType: latestRequest.requestType,
      applicantId: latestRequest.applicantId,
    });
  } catch (err) {
    return respondError(c, err, "ステータス取得に失敗しました");
  }
});

/** 「修正して再提出」ボタンの遷移先パス解決(画面構成再編フェーズ5) */
workflowTasksRouter.get(
  "/edit-path/:targetId",
  describeApiRoute({
    summary: "「修正して再申請」の遷移先パス解決",
    tags: ["workflow-tasks"],
    responseSchema: workflowEditPathResponseSchema,
    responses: { 200: { description: "解決された編集画面パス(見つからない場合はnull)", schema: workflowEditPathResponseSchema } },
  }),
  async (c) => {
  try {
    const targetId = c.req.param("targetId");
    const targetType = c.req.query("targetType") || "";
    if (!targetType) {
      return c.json({ path: null });
    }
    const db = createWorkflowTasksDb(c.env.DB);
    const path = await WorkflowTasksService.resolveEditPath(db, targetType, targetId);
    return c.json({ path });
  } catch (err) {
    return respondError(c, err, "編集画面パスの解決に失敗しました");
  }
});

/** 申請の取下げ（クローズ）処理 */
workflowTasksRouter.post(
  "/cancel",
  describeMutationRoute({
    successSchema: successMessageResponseSchema,
    summary: "申請の取下げ(クローズ)処理",
    tags: ["workflow-tasks"],
    json: CancelRequestSchema,
    successDescription: "取下げ成功",
  }),
  async (c) => {
  try {
    const rawBody = await c.req.json();
    const parseResult = v.safeParse(CancelRequestSchema, rawBody);

    if (!parseResult.success) {
      return respondValidationError(c, parseResult.issues);
    }

    const userId = await getSessionUserId(c);
    if (!userId) return unauthorized(c);

    const db = createWorkflowTasksDb(c.env.DB);
    const result = await WorkflowTasksService.cancelTask(requestScopeOf(c), db, {
      ...parseResult.output,
      userId,
    });
    return c.json(result);
  } catch (err) {
    return respondError(c, err, "取下げに失敗しました");
  }
});

export { workflowTasksRouter };
