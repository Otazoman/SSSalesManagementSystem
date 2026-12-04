import { WorkflowTasksRepository, type ApprovalFlow, type ApprovalFlowStep, type MasterApprovalRequest } from "./workflow-tasks.repository";
import type { AppDb } from "../../../platform/db/create-db";

// 承認フローと段の定義(件数の少ない設定の表)の読み込みと、フローの選び方(申請履歴・承認待ちの一覧で共用)
export interface FlowDefinitions {
  flowsById: Map<string, ApprovalFlow>;
  activeFlowsByType: Map<string, ApprovalFlow[]>;
  stepsByFlow: Map<string, ApprovalFlowStep[]>;
}
export type FlowDefinitionsLoader = () => Promise<FlowDefinitions>;

// 承認フローと段の定義(件数の少ない設定の表)を、1リクエストで1回だけ読む
export function createFlowDefinitionsLoader(db: AppDb): FlowDefinitionsLoader {
  let pending: Promise<FlowDefinitions> | null = null;
  return () => {
    if (!pending) {
      pending = (async () => {
        const [flows, steps] = await Promise.all([
          WorkflowTasksRepository.getAllApprovalFlows(db),
          WorkflowTasksRepository.getAllApprovalFlowSteps(db),
        ]);
        const flowsById = new Map(flows.map((f) => [f.id, f]));
        const activeFlowsByType = new Map<string, ApprovalFlow[]>();
        for (const f of flows) {
          if (!f.isActive) continue;
          const list = activeFlowsByType.get(f.requestType) ?? [];
          list.push(f);
          activeFlowsByType.set(f.requestType, list);
        }
        const stepsByFlow = new Map<string, ApprovalFlowStep[]>();
        for (const s of steps) {
          const list = stepsByFlow.get(s.flowId) ?? [];
          list.push(s);
          stepsByFlow.set(s.flowId, list);
        }
        return { flowsById, activeFlowsByType, stepsByFlow };
      })();
    }
    return pending;
  };
}

// WorkflowTasksRepository.resolveFlowForRequest(+ getActiveFlow)でフローを選ぶのに金額が要るか。
// 金額が要るのは「申請に記録されたフローが無い」かつ「その種類の有効なフローが複数ある」場合だけ
export function flowNeedsAmount(defs: FlowDefinitions, reqParent: MasterApprovalRequest): boolean {
  const direct = reqParent.flowId ? defs.flowsById.get(reqParent.flowId) : undefined;
  return !direct && (defs.activeFlowsByType.get(reqParent.targetType) ?? []).length > 1;
}

// resolveFlowForRequest(+ getActiveFlow)と同じ選び方を、読み込み済みの定義で行う(金額は要る時だけ取得する)
export async function resolveFlowFromDefinitions(
  defs: FlowDefinitions,
  reqParent: MasterApprovalRequest,
  getAmount: () => Promise<number>,
): Promise<ApprovalFlow | null> {
  const direct = reqParent.flowId ? defs.flowsById.get(reqParent.flowId) : undefined;
  if (direct) return direct;
  const matches = defs.activeFlowsByType.get(reqParent.targetType) ?? [];
  if (matches.length <= 1) return matches[0] || null;
  const amount = await getAmount();
  return matches.find((f) => f.minAmount <= amount && f.maxAmount >= amount) || matches[0];
}
