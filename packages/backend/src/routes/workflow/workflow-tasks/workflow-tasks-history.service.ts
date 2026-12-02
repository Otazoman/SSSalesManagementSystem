import { resolveHistoryTargetNames } from "./history-target-names";
import { pickDisplayNames, resolvePreviewDisplayNames } from "./preview-display-names";
import { NotFoundError } from "../../../platform/http/http-error";
import { getTargetAdapter } from "../../../workflow-engine/target-adapters/registry";
import { WorkflowTasksRepository, type UserRole, type MasterApprovalRequest, type WorkflowLog } from "./workflow-tasks.repository";
import type { HistoryQuery } from "./workflow-tasks.schema";
import { PaginationParams, toOffset, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { resolveTargetAmountForFlow, type FlowProgressStep, type HistoryItem } from "./workflow-tasks-shared";
import type { AppDb } from "../../../platform/db/create-db";
import { buildFlowProgressSteps, type FlowProgressCaches } from "./history-flow-progress";
import { createFlowDefinitionsLoader, resolveFlowFromDefinitions, type FlowDefinitionsLoader } from "./history-flow-definitions";
import { prepareFlowProgressContext } from "./history-flow-context";
import { isResolvedApprover, loadFirstDepartmentByUser } from "./history-approver-scope";

// #14-2⑥: 元々1851行あったworkflow-tasks.service.tsから、承認フロー進捗の構築(buildFlowProgress)・
// 申請履歴・進捗一覧(getHistory/getHistoryPage、ステータスタブ件数計算・絞り込み)の部分を分割
// したもの。ロジック変更なし。workflow-tasks.service.ts自体は薄いファサードとして残す
// (sales-order.service.tsと同じ方針)。
// TSK-019 19-10: 承認フローの定義・段の組み立て・部署の判定は history-*.ts に分けた。ここの名前(export)は今までどおり使える。

export class WorkflowTasksHistoryService {
  static async buildFlowProgress(
    db: AppDb,
    reqParent: MasterApprovalRequest,
    targetId: string,
    targetType: string,
    caches: FlowProgressCaches,
  ): Promise<FlowProgressStep[]> {
    return buildFlowProgressSteps(db, reqParent, targetId, targetType, caches);
  }


  /**
   * PERF-02: 申請履歴の一覧の判定に使う軽い行を集める(名前・プレビュー・承認の進み具合はまだ付けない)。
   * 表示対象の判定(自分の申請・自分の操作・自分が承認者)、申請者・期間の絞り込み、並べ替えは、この行だけで行う。
   * 以前は全ての行に名前・プレビュー・承認の進み具合を付けてから絞り込んでいたため、問い合わせの回数が
   * 申請の件数に比例していた。判定の内容は以前と同じ。
   */
  static async collectHistoryRows(
    db: AppDb,
    queryParams: HistoryQuery,
    // BUG-125: 指定すると、その1行だけを読んで判定する(行ごとの判定のため、結果は全件を集めてから探すのと同じ)
    options: { logId?: string } = {},
  ): Promise<{ rows: HistoryRow[]; isAdmin: boolean; defs: FlowDefinitionsLoader }> {
    const {
      userId: loginUserId,
      status: filterStatus,
      applicantId: filterApplicantId,
      startDate: filterStartDate,
      endDate: filterEndDate,
    } = queryParams;

    const myUserRoles: UserRole[] = await WorkflowTasksRepository.getUserRoles(
      db,
      loginUserId,
    );
    const isAdmin = myUserRoles.some(
      (ur: UserRole) => ur.roleId === "admin" || ur.roleId === "workflow_admin",
    );
    const myRoleIds = myUserRoles.map((ur: UserRole) => ur.roleId);
    const defs = createFlowDefinitionsLoader(db);

    let fetched = await WorkflowTasksRepository.getHistoryRows(db, {
      isAdmin,
      loginUserId,
      myRoleIds,
      statusFilter: filterStatus,
      logId: options.logId,
    });

    if (!isAdmin) {
      // 💡 不具合修正(2026-08-25)の部署スコープの判定: 自分の申請でも自分が実際に処理したログでもない
      // (=ロール一致だけで拾われた)行は、ログインユーザーが本当に承認者として解決されるかを確かめる。
      // 以前は対象ごとに WorkflowEngine.resolveApprovers() で DB に問い合わせていたが、PERF-02 で、
      // まとめて取得したフローの段・申請者の所属と、ログインユーザーのロールから同じ判定を計算する
      // (isResolvedApprover。resolveApprovers と同じ結果になることはテストで確かめている)。
      const needsDeptCheck = (row: (typeof fetched)[number]) => {
        const log = row.log;
        if (log.approverId === loginUserId || Boolean(row.ownTarget)) return false;
        // 部署未指定(会社全体)で当該ロールを保持している場合は、部署を問わず許可
        const isCompanyWideForThisRole = myUserRoles.some(
          (ur: UserRole) =>
            ur.roleId === log.approverRoleId &&
            (ur.departmentSurrogateId === null || ur.departmentSurrogateId === ""),
        );
        return !isCompanyWideForThisRole;
      };

      const checkRows = fetched.filter(needsDeptCheck);
      if (checkRows.length > 0) {
        const loaded = await defs();
        const pendingApplicantIds = checkRows
          .map((r) => r.pendingParent?.applicantId)
          .filter((id): id is string => Boolean(id));
        const [firstDeptByUser, loginUserActive] = await Promise.all([
          loadFirstDepartmentByUser(db, pendingApplicantIds),
          WorkflowTasksRepository.isUserActive(db, loginUserId),
        ]);
        const deptScopeCache = new Map<string, boolean>();
        for (const row of checkRows) {
          const log = row.log;
          const cacheKey = `${log.targetType}:${log.targetId}:${log.layer}:${log.approverRoleId}`;
          if (deptScopeCache.has(cacheKey)) continue;
          const reqParent = row.pendingParent;
          if (!reqParent) {
            deptScopeCache.set(cacheKey, false);
            continue;
          }
          const activeFlow = await resolveFlowFromDefinitions(loaded, reqParent, () =>
            resolveTargetAmountForFlow(db, reqParent.targetType, reqParent.targetId),
          );
          const stepDef = activeFlow
            ? (loaded.stepsByFlow.get(activeFlow.id) ?? []).find((s) => s.stepOrder === log.layer)
            : undefined;
          const deptSurrogateId =
            stepDef?.targetDepartmentSurrogateId ||
            reqParent.applicantDepartmentSurrogateId ||
            firstDeptByUser.get(reqParent.applicantId) ||
            null;
          deptScopeCache.set(
            cacheKey,
            isResolvedApprover({
              myUserRoles,
              loginUserActive,
              roleId: log.approverRoleId,
              deptSurrogateId,
            }),
          );
        }
        fetched = fetched.filter(
          (row) =>
            !needsDeptCheck(row) ||
            deptScopeCache.get(
              `${row.log.targetType}:${row.log.targetId}:${row.log.layer}:${row.log.approverRoleId}`,
            ) === true,
        );
      }
    }

    const rows: HistoryRow[] = [];
    for (const { log, parent: reqParent } of fetched) {
      if (!reqParent) continue;

      if (!isAdmin) {
        const isMyOwnRequest = reqParent.applicantId === loginUserId;
        const isMyAction = log.approverId === loginUserId;
        const isPendingForMe =
          log.status === "PENDING" && myRoleIds.includes(log.approverRoleId);

        if (!isMyOwnRequest && !isMyAction && !isPendingForMe) continue;
        if (
          !isMyAction &&
          !isPendingForMe &&
          filterApplicantId &&
          reqParent.applicantId !== loginUserId
        )
          continue;
      }

      if (filterApplicantId) {
        const isMatch = reqParent.applicantId
          .toLowerCase()
          .includes(filterApplicantId.toLowerCase());
        if (!isMatch) continue;
      }

      if (reqParent.createdAt) {
        const requestDateStr = new Date(reqParent.createdAt)
          .toISOString()
          .split("T")[0];
        if (filterStartDate && requestDateStr < filterStartDate) continue;
        if (filterEndDate && requestDateStr > filterEndDate) continue;
      }

      rows.push({
        log,
        reqParent,
        status: log.status,
        parentStatus: reqParent.status,
        targetId: log.targetId,
        performedAt: log.performedAt,
      });
    }

    const getPriority = (status: string) => {
      if (status === "PENDING") return 1;
      if (status === "REMANDED") return 2;
      return 3;
    };
    rows.sort((a, b) => {
      const pA = getPriority(a.status);
      const pB = getPriority(b.status);
      if (pA !== pB) return pA - pB;
      const tA = a.performedAt ? new Date(a.performedAt).getTime() : 0;
      const tB = b.performedAt ? new Date(b.performedAt).getTime() : 0;
      return tB - tA;
    });

    return { rows, isAdmin, defs };
  }

  /**
   * PERF-02: 軽い行に、名前・プレビュー・承認の進み具合を付けて HistoryItem にする(渡した行だけ)。
   * ユーザー名・ロール名・フローの段・関連する履歴・承認者の候補は、行ごとではなく表ごとにまとめて取得する。
   * プレビューは種類ごとのアダプターで、申請1件につき1回取得する(以前と同じ)。
   */
  static async buildHistoryItems(
    db: AppDb,
    rows: HistoryRow[],
    defs: FlowDefinitionsLoader,
  ): Promise<HistoryItem[]> {
    if (rows.length === 0) return [];

    const requests = new Map<string, { reqParent: MasterApprovalRequest; targetId: string; targetType: string }>();
    for (const row of rows) {
      if (!requests.has(row.reqParent.id)) {
        requests.set(row.reqParent.id, {
          reqParent: row.reqParent,
          targetId: row.log.targetId,
          targetType: row.log.targetType,
        });
      }
    }
    const requestList = [...requests.values()];

    const { caches, nameOf, firstDeptByUser } = await prepareFlowProgressContext(
      db,
      requestList,
      defs,
      rows.map((r) => r.log.approverId).filter((id): id is string => Boolean(id)),
    );

    const previewByRequest = new Map<string, { targetName: string; snapshotNew: unknown; snapshotOld: unknown }>();
    const flowProgressByRequest = new Map<string, FlowProgressStep[]>();
    for (const { reqParent, targetId, targetType } of requestList) {
      const historyAdapter = getTargetAdapter(targetType);
      previewByRequest.set(
        reqParent.id,
        historyAdapter?.getHistoryPreview
          ? await historyAdapter.getHistoryPreview({
              db,
              requestId: reqParent.id,
              targetId,
              requestType: reqParent.requestType,
            })
          : { targetName: "不明なマスタ", snapshotNew: null, snapshotOld: null },
      );
      flowProgressByRequest.set(
        reqParent.id,
        await WorkflowTasksHistoryService.buildFlowProgress(db, reqParent, targetId, targetType, caches),
      );
    }

    // BUG-089: プレビューの中の番号の名前を、表ごとに1回ずつまとめて引く
    const allNames = await resolvePreviewDisplayNames(
      db,
      [...previewByRequest.values()].flatMap((p) => [p.snapshotNew, p.snapshotOld]),
    );

    return rows.map(({ log, reqParent }) => {
      const preview = previewByRequest.get(reqParent.id)!;
      return {
        logId: log.id,
        requestId: reqParent.id,
        targetType: log.targetType,
        targetId: log.targetId,
        targetName: preview.targetName,
        layer: log.layer,
        requestType: reqParent.requestType,
        applicantId: `${nameOf(reqParent.applicantId)} (ID: ${reqParent.applicantId.substring(0, 8)})`,
        applicantDepartmentId: firstDeptByUser.get(reqParent.applicantId) ?? null,
        status: log.status,
        comment: log.comment,
        performedAt: log.performedAt,
        approverName: log.approverId ? nameOf(log.approverId) : null,
        snapshotNew: preview.snapshotNew,
        snapshotOld: preview.snapshotOld,
        displayNames: pickDisplayNames(allNames, [preview.snapshotNew, preview.snapshotOld]),
        parentStatus: reqParent.status,
        flowProgress: flowProgressByRequest.get(reqParent.id)!,
      };
    });
  }

  /** 全ての行を組み立てて返す(ページ指定なしの形。画面からは使わず、テスト・他機能のテストが使う) */
  static async getHistory(
    db: AppDb,
    queryParams: HistoryQuery,
  ): Promise<{ histories: HistoryItem[]; isAdmin: boolean }> {
    const { rows, isAdmin, defs } = await WorkflowTasksHistoryService.collectHistoryRows(
      db,
      queryParams,
    );
    const histories = await WorkflowTasksHistoryService.buildHistoryItems(db, rows, defs);
    return { histories, isAdmin };
  }

  static computeHistoryCounts(historiesList: Array<{ status: string }>) {
    return {
      approved: historiesList.filter((h) => h.status === "APPROVED").length,
      remanded: historiesList.filter((h) => h.status === "REMANDED").length,
      pending: historiesList.filter((h) => h.status === "PENDING").length,
      canceled: historiesList.filter((h) => h.status === "CANCELED").length,
    };
  }

  static applyUiStatusFilter<T extends { status: string; parentStatus: string; targetId: string }>(
    historiesList: T[],
    uiStatus: string | null | undefined,
  ): T[] {
    const filtered = historiesList.filter((item) => {
      if (!uiStatus || uiStatus === "all") {
        return true;
      }

      if (uiStatus === "ACTIVE_TASKS") {
        if (
          item.status === "CANCELED" ||
          item.parentStatus === "CANCELED" ||
          item.parentStatus === "CLOSED"
        ) {
          return false;
        }
        const isPending = item.status === "PENDING";
        const isRemandedWithBadge =
          item.status === "REMANDED" && item.parentStatus === "REMANDED";
        return isPending || isRemandedWithBadge;
      }

      if (uiStatus === "REMANDED") {
        return item.status === "REMANDED";
      }

      return item.status === uiStatus;
    });

    if (uiStatus === "ACTIVE_TASKS") {
      const seenTargetIds = new Set<string>();
      return filtered.filter((item) => {
        if (seenTargetIds.has(item.targetId)) return false;
        seenTargetIds.add(item.targetId);
        return true;
      });
    }

    return filtered;
  }

  // PERF-02: 件数の集計・タブの絞り込み・ページの切り出しは軽い行で行い、名前・プレビュー・承認の進み具合は
  // 切り出した1ページ分の行にだけ付ける
  static async getHistoryPage(
    db: AppDb,
    queryParams: HistoryQuery,
    params: PaginationParams,
  ) {
    const uiStatus = queryParams.status;
    const { rows, isAdmin, defs } = await WorkflowTasksHistoryService.collectHistoryRows(db, {
      ...queryParams,
      status: undefined,
    });

    const counts = WorkflowTasksHistoryService.computeHistoryCounts(rows);
    const filtered = WorkflowTasksHistoryService.applyUiStatusFilter(rows, uiStatus);

    const start = toOffset(params);
    const pageRows = filtered.slice(start, start + params.limit);
    // BUG-119: 一覧では申請の中身(プレビュー)・承認の進み具合を作らない(行を開いた時に getHistoryDetail で読む)
    void defs;
    const data = await WorkflowTasksHistoryService.buildHistoryListItems(db, pageRows);
    return {
      ...buildListResponse(data, buildPaginationMeta(params, filtered.length)),
      isAdmin,
      counts,
    };
  }

  /**
   * BUG-119: 申請履歴の一覧用の軽い行。名前(申請者・承認者・対象)だけをまとめて引き、申請の中身(プレビュー)・承認の進み具合は付けない
   * (snapshotNew・snapshotOld は null、flowProgress は空。画面は行を開いた時に GET /history/:logId/detail で読む)。
   * 以前は1ページ(50件)の申請ごとに中身を読んでいたため、CPU の上限を超えていた。
   */
  static async buildHistoryListItems(db: AppDb, rows: HistoryRow[]): Promise<HistoryItem[]> {
    if (rows.length === 0) return [];
    const userIds = [
      ...rows.map((r) => r.reqParent.applicantId),
      ...rows.map((r) => r.log.approverId).filter((id): id is string => Boolean(id)),
    ];
    const [users, targetNames] = await Promise.all([
      WorkflowTasksRepository.getUsersByIds(db, [...new Set(userIds)]),
      resolveHistoryTargetNames(db, rows.map((r) => ({ targetType: r.log.targetType, targetId: r.log.targetId }))),
    ]);
    const userNames = new Map(users.map((u: { id: string; name: string | null }) => [u.id, u.name]));
    const nameOf = (userId: string) => userNames.get(userId) || userId;
    return rows.map(({ log, reqParent }) => ({
      logId: log.id,
      requestId: reqParent.id,
      targetType: log.targetType,
      targetId: log.targetId,
      targetName: targetNames.get(`${log.targetType}:${log.targetId}`) ?? log.targetId,
      layer: log.layer,
      requestType: reqParent.requestType,
      applicantId: `${nameOf(reqParent.applicantId)} (ID: ${reqParent.applicantId.substring(0, 8)})`,
      applicantDepartmentId: null,
      status: log.status,
      comment: log.comment,
      performedAt: log.performedAt,
      approverName: log.approverId ? nameOf(log.approverId) : null,
      snapshotNew: null,
      snapshotOld: null,
      displayNames: {},
      parentStatus: reqParent.status,
      flowProgress: [],
    }));
  }

  /**
   * BUG-119: 申請履歴の行を開いた時の中身(プレビュー・承認の進み具合・申請者の所属)。見られる行(一覧と同じ判定)だけを返す
   */
  static async getHistoryDetail(db: AppDb, queryParams: HistoryQuery, logId: string): Promise<HistoryItem> {
    // BUG-125: 以前は見られる履歴を全件集めてから1件を探していた。logId の1行だけを読み、同じ判定をする
    const { rows, defs } = await WorkflowTasksHistoryService.collectHistoryRows(
      db,
      { ...queryParams, status: undefined },
      { logId },
    );
    const row = rows.find((r) => r.log.id === logId);
    if (!row) throw new NotFoundError("対象の申請履歴が見つかりません");
    const [item] = await WorkflowTasksHistoryService.buildHistoryItems(db, [row], defs);
    return item;
  }
}

// ==========================================
// PERF-02: 申請履歴の軽い行と、まとめて取得したデータからの判定
// ==========================================

/** 申請履歴の軽い行(名前・プレビュー・承認の進み具合を付ける前) */
export interface HistoryRow {
  log: WorkflowLog;
  reqParent: MasterApprovalRequest;
  status: string;
  parentStatus: string;
  targetId: string;
  performedAt: Date | null;
}

export { createFlowDefinitionsLoader, flowNeedsAmount, resolveFlowFromDefinitions } from "./history-flow-definitions";
export type { FlowDefinitionsLoader } from "./history-flow-definitions";
export { prepareFlowProgressContext } from "./history-flow-context";
export { isResolvedApprover, loadFirstDepartmentByUser } from "./history-approver-scope";
