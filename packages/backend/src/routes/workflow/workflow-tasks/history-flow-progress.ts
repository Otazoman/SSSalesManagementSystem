import { WorkflowEngine } from "../../../workflow-engine/engine";
import { WorkflowTasksRepository, type ApprovalFlowStep, type MasterApprovalRequest, type WorkflowLog } from "./workflow-tasks.repository";
import type { AppDb } from "../../../platform/db/create-db";
import type { FlowProgressStep } from "./workflow-tasks-shared";

// 申請の承認の進み具合(段ごとの状態・承認者・ロール名)を組み立てる。呼び出し側がまとめて取得したデータ(caches)を使う
export interface FlowProgressCaches {
  getTargetAmount: (
    targetType: string,
    targetId: string,
  ) => Promise<number>;
  resolveFlow: (
    request: MasterApprovalRequest,
    amount: number,
  ) => ReturnType<typeof WorkflowTasksRepository.resolveFlowForRequest>;
  getFlowSteps: (flowId: string) => Promise<ApprovalFlowStep[]>;
  getRelatedLogs: (
    targetId: string,
    targetType: string,
    createdAt: MasterApprovalRequest["createdAt"],
  ) => Promise<WorkflowLog[]>;
  getUserName: (userId: string) => Promise<string | null>;
  getRoleName: (roleId: string) => Promise<string | null>;
  // PERF-02: 未処理の段の承認者候補の氏名(", " 区切り。いなければ null)を、まとめて取得したデータから返す。
  // 指定が無い場合は、今までどおり段ごとに WorkflowEngine.resolveApprovers で解決する
  resolveCandidateNames?: (
    reqParent: MasterApprovalRequest,
    step: ApprovalFlowStep,
  ) => Promise<string | null>;
}

export async function buildFlowProgressSteps(
  db: AppDb,
  reqParent: MasterApprovalRequest,
  targetId: string,
  targetType: string,
  caches: FlowProgressCaches,
): Promise<FlowProgressStep[]> {
  const flowProgress: FlowProgressStep[] = [];
  const amount = await caches.getTargetAmount(targetType, targetId);
  const activeFlow = await caches.resolveFlow(reqParent, amount);

  if (!activeFlow) return flowProgress;

  const flowSteps = await caches.getFlowSteps(activeFlow.id);
  const relatedLogs = await caches.getRelatedLogs(
    targetId,
    targetType,
    reqParent.createdAt,
  );

  for (const step of flowSteps) {
    const matchingLog = relatedLogs.find(
      (l: WorkflowLog) => l.layer === step.stepOrder,
    );

    let stepStatus = "PENDING";
    let performedBy: string | null = null;
    let performedAt: string | null = null;
    let comment: string | null = null;

    if (matchingLog) {
      stepStatus = matchingLog.status;
      comment = matchingLog.comment;
      performedAt = matchingLog.performedAt
        ? new Date(matchingLog.performedAt).toISOString()
        : null;
      if (matchingLog.approverId) {
        performedBy = await caches.getUserName(matchingLog.approverId);
      }
    }

    if (!performedBy && caches.resolveCandidateNames) {
      performedBy = await caches.resolveCandidateNames(reqParent, step);
    } else if (!performedBy) {
      try {
        const allowedIds: string[] = await WorkflowEngine.resolveApprovers(
          db,
          reqParent.applicantId,
          step.approverRoleId,
          step.targetDepartmentSurrogateId ||
            reqParent.applicantDepartmentSurrogateId ||
            null,
        );
        if (allowedIds.length > 0) {
          const names = await WorkflowTasksRepository.getUserNamesByIds(
            db,
            allowedIds,
          );
          if (names.length > 0) {
            performedBy = names.join(", ");
          }
        }
      } catch (engineErr) {
        console.error("事前承認候補者の解決に失敗しました:", engineErr);
      }
    }

    let roleName = step.approverRoleId;
    try {
      const matchedRoleName = await caches.getRoleName(step.approverRoleId);
      if (matchedRoleName) {
        roleName = matchedRoleName;
      }
    } catch (dbErr) {
      console.error("ロール名の動的解決に失敗しました:", dbErr);
    }

    flowProgress.push({
      stepOrder: step.stepOrder,
      stepName: step.stepName || null,
      roleId: step.approverRoleId,
      roleName,
      departmentId: step.targetDepartmentSurrogateId || null,
      status: stepStatus,
      performedBy,
      performedAt,
      comment,
    });
  }

  return flowProgress;
}
