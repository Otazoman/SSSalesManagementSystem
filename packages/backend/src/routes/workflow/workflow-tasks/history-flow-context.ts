import { WorkflowTasksRepository, type ApprovalFlowStep, type MasterApprovalRequest } from "./workflow-tasks.repository";
import type { AppDb } from "../../../platform/db/create-db";
import { resolveTargetAmountForFlow } from "./workflow-tasks-shared";
import { flowNeedsAmount, resolveFlowFromDefinitions, type FlowDefinitionsLoader } from "./history-flow-definitions";
import { loadFirstDepartmentByUser } from "./history-approver-scope";

/**
 * PERF-02・PERF-03: 申請(複数)の承認の進み具合(buildFlowProgress)を、行ごとではなく表ごとにまとめて取得したデータで
 * 組み立てるための準備。関連する履歴・ロール名・申請者の先頭の所属・承認者の候補・ユーザー名を1回ずつ取得する。
 * extraUserIds: 呼び出し側が氏名を使うユーザー(履歴の承認者など)。nameOf で引ける
 */
export async function prepareFlowProgressContext(
  db: AppDb,
  requestList: Array<{ reqParent: MasterApprovalRequest; targetId: string; targetType: string }>,
  defs: FlowDefinitionsLoader,
  extraUserIds: string[],
) {
  const applicantIds = requestList.map((r) => r.reqParent.applicantId);
  const loaded = await defs();
  // 承認者の候補を取得するロール: 使うフローの段のロール。金額で選ぶフローは金額が分かるまで決まらないため、
  // その種類の有効なフローの段をすべて含める
  const usedFlowSteps = new Map<string, ApprovalFlowStep[]>();
  for (const { reqParent } of requestList) {
    const flows = flowNeedsAmount(loaded, reqParent)
      ? (loaded.activeFlowsByType.get(reqParent.targetType) ?? [])
      : [await resolveFlowFromDefinitions(loaded, reqParent, () => Promise.resolve(0))];
    for (const flow of flows) {
      if (flow) usedFlowSteps.set(flow.id, loaded.stepsByFlow.get(flow.id) ?? []);
    }
  }
  const stepRoleIds = [...usedFlowSteps.values()].flat().map((s) => s.approverRoleId);

  const [relatedLogsAll, roleRows, firstDeptByUser, candidates] = await Promise.all([
    WorkflowTasksRepository.getWorkflowLogsByTargetIds(
      db,
      requestList.map((r) => r.targetId),
    ),
    WorkflowTasksRepository.getAllRoleNames(db),
    loadFirstDepartmentByUser(db, applicantIds),
    stepRoleIds.length > 0
      ? WorkflowTasksRepository.getActiveApproverCandidates(db, stepRoleIds)
      : Promise.resolve([]),
  ]);
  const roleNames = new Map(roleRows.map((r) => [r.id, r.name]));

  const userIds = [
    ...applicantIds,
    ...extraUserIds,
    ...relatedLogsAll.map((l) => l.approverId).filter((id): id is string => Boolean(id)),
    ...candidates.map((c) => c.userId),
  ];
  const users = await WorkflowTasksRepository.getUsersByIds(db, userIds);
  const userNames = new Map(users.map((u) => [u.id, u.name]));
  // getUserName と同じ: 氏名が無ければ id
  const nameOf = (userId: string) => userNames.get(userId) || userId;

  // 金額は、フローを金額で選ぶ必要がある対象だけ取得する(以前は対象ごとに必ず取得していた)
  const amountCache = new Map<string, Promise<number>>();
  const amountNeeded = new Set(
    requestList
      .filter(({ reqParent }) => flowNeedsAmount(loaded, reqParent))
      .map(({ targetType, targetId }) => `${targetType}:${targetId}`),
  );
  const getTargetAmount = async (targetType: string, targetId: string) => {
    const key = `${targetType}:${targetId}`;
    if (!amountNeeded.has(key)) return 0;
    if (!amountCache.has(key)) amountCache.set(key, resolveTargetAmountForFlow(db, targetType, targetId));
    return amountCache.get(key)!;
  };

  const caches = {
    getTargetAmount,
    resolveFlow: async (reqParent: MasterApprovalRequest, amount: number) =>
      resolveFlowFromDefinitions(loaded, reqParent, () => Promise.resolve(amount)),
    getFlowSteps: async (flowId: string) => loaded.stepsByFlow.get(flowId) ?? [],
    // getWorkflowLogsForFlowProgress と同じ: 対象の履歴のうち、承認待ちか、申請の日時以降に処理されたもの(段の順)
    getRelatedLogs: async (targetId: string, targetType: string, createdAt: unknown) => {
      const since = createdAt ? new Date(createdAt as any).getTime() : null;
      return relatedLogsAll.filter(
        (l) =>
          l.targetId === targetId &&
          l.targetType === targetType &&
          (l.status === "PENDING" ||
            (since !== null && l.performedAt !== null && new Date(l.performedAt).getTime() >= since)),
      );
    },
    getUserName: async (userId: string) => nameOf(userId),
    getRoleName: async (roleId: string) => roleNames.get(roleId) || null,
    // WorkflowEngine.resolveApprovers + getUserNamesByIds と同じ: 段の部署(無ければ申請の部署、
    // さらに無ければ申請者の先頭の所属)のロール保持者(部署未指定の保持者を含む)の氏名
    resolveCandidateNames: async (reqParent: MasterApprovalRequest, step: ApprovalFlowStep) => {
      const deptSurrogateId =
        step.targetDepartmentSurrogateId ||
        reqParent.applicantDepartmentSurrogateId ||
        firstDeptByUser.get(reqParent.applicantId) ||
        null;
      const allowed = new Set(
        candidates
          .filter(
            (c) =>
              c.roleId === step.approverRoleId &&
              (!deptSurrogateId ||
                c.departmentSurrogateId === deptSurrogateId ||
                c.departmentSurrogateId === null),
          )
          .map((c) => c.userId),
      );
      if (allowed.size === 0) return null;
      const names = users.filter((u) => allowed.has(u.id)).map((u) => u.name);
      return names.length > 0 ? names.join(", ") : null;
    },
  };


  return { caches, nameOf, firstDeptByUser };
}
