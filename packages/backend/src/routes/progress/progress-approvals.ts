import type { ProgressRepository } from "./progress.repository";
import type { ProgressApproval } from "./progress.schema";
import { groupBy } from "./progress-case-model";

  // 伝票ごとの最新の承認申請から、承認ステップの進み具合と現在の承認待ちロールを求める。
  // ワークフローログは「通過済みステップ=APPROVED」「現在のステップ=PENDING」の1行ずつが
  // 順次追加される方式のため、APPROVED件数=完了ステップ数、PENDING行のロール=承認待ちロールとなる
export async function resolveProgressApprovals(repo: ProgressRepository, targetIds: string[]): Promise<Map<string, ProgressApproval>> {
  const latest = await repo.findLatestApprovalRequests(targetIds);
  const result = new Map<string, ProgressApproval>();
  if (latest.size === 0) return result;

  const requests = [...latest.values()];
  const logs = await repo.findWorkflowLogsByRequest(requests.map((r) => r.id));
  const logsByRequest = groupBy(logs, (l) => l.requestId);
  const stepCounts = await repo.countFlowSteps(requests.map((r) => r.flowId).filter((id): id is string => !!id));
  const roleNames = await repo.findRoleNames(
    logs.filter((l) => l.status === "PENDING").map((l) => l.approverRoleId),
  );

  for (const [targetId, request] of latest) {
    const requestLogs = logsByRequest.get(request.id) ?? [];
    const approvedLayers = requestLogs.filter((l) => l.status === "APPROVED").length;
    const pending = requestLogs.find((l) => l.status === "PENDING");
    const totalLayers = Math.max(
      request.flowId ? (stepCounts.get(request.flowId) ?? 0) : 0,
      ...requestLogs.map((l) => l.layer),
    );
    result.set(targetId, {
      requestStatus: request.status,
      approvedLayers,
      totalLayers,
      pendingRoleName: pending ? (roleNames.get(pending.approverRoleId) ?? null) : null,
    });
  }
  return result;
}
