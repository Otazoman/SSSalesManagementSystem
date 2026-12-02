import type { ProgressRepository } from "./progress.repository";
import { PROGRESS_STAGE_KEYS, type ProgressRow, type ProgressStageDoc, type ProgressStageKey } from "./progress.schema";
import { computeNextStages, computeUnissuedStages } from "./progress-next-step";
import { splitDeptRole, type ProgressCase } from "./progress-case-model";
import { resolveProgressApprovals } from "./progress-approvals";

  // PERF-11: 返す行にだけ、担当者名・取引先名・プロジェクト名・承認の進み具合・担当設定・次工程を付ける(まとめて1回)
export async function decorateProgressCases(repo: ProgressRepository, cases: ProgressCase[]): Promise<ProgressRow[]> {
  if (cases.length === 0) return [];
  const rawRows = cases;
  const allDocs = rawRows.flatMap((r) => PROGRESS_STAGE_KEYS.flatMap((k) => r.stages[k]));
  const [owners, caseAssignments] = await Promise.all([
    repo.findStageOwners(),
    repo.findCaseAssignments(rawRows.map((r) => r.root.id)),
  ]);
  const deptRoleOwners = owners.filter((o) => o.assigneeType === "DEPT_ROLE").map((o) => splitDeptRole(o.assigneeRef));
  const [partnerNames, userNames, approvalById, roleNames, projectNames, deptNames] = await Promise.all([
    repo.findPartnerNames(rawRows.map((r) => r.partnerId).filter((id): id is string => !!id)),
    repo.findUserNamesByEmployeeNumber([
      ...allDocs.map((d) => d.assigneeEmployeeNumber).filter((n): n is string => !!n),
      ...caseAssignments.map((a) => a.employeeNumber),
      ...owners.filter((o) => o.assigneeType === "USER").map((o) => o.assigneeRef),
    ]),
    resolveProgressApprovals(repo, allDocs.map((d) => d.id)),
    repo.findRoleNames([
      ...owners.filter((o) => o.assigneeType === "ROLE").map((o) => o.assigneeRef),
      ...deptRoleOwners.map((d) => d.roleId),
    ]),
    repo.findProjectNames(rawRows.map((r) => r.projectId).filter((id): id is string => !!id)),
    repo.findDepartmentNames(deptRoleOwners.map((d) => d.deptId)),
  ]);
  // 担当の解決順: 案件×工程の個別割当 > 工程の既定担当(個人 or ロール)
  const ownerByStage = new Map(owners.map((o) => [o.stageKey, o]));
  const caseKey = (kind: string, id: string, stage: string) => `${kind}::${id}::${stage}`;
  const caseEmployee = new Map(
    caseAssignments.map((a) => [caseKey(a.rootKind, a.rootId, a.stageKey), a.employeeNumber]),
  );
  const nameOf = (employeeNumber: string) => userNames.get(employeeNumber) ?? employeeNumber;
  const resolveAssignee = (
    kind: string,
    id: string,
    stage: ProgressStageKey,
  ): { name: string; source: "case" | "stage" } | null => {
    const individual = caseEmployee.get(caseKey(kind, id, stage));
    if (individual) return { name: nameOf(individual), source: "case" };
    const owner = ownerByStage.get(stage);
    if (!owner) return null;
    let name: string;
    if (owner.assigneeType === "USER") {
      name = nameOf(owner.assigneeRef);
    } else if (owner.assigneeType === "DEPT_ROLE") {
      const { deptId, roleId } = splitDeptRole(owner.assigneeRef);
      name = `部署/ロール: ${deptNames.get(deptId) ?? deptId} / ${roleNames.get(roleId) ?? roleId}`;
    } else {
      name = `ロール: ${roleNames.get(owner.assigneeRef) ?? owner.assigneeRef}`;
    }
    return { name, source: "stage" };
  };

  return rawRows.map(({ root, partnerId, title, projectId, stages, completion, stageStatuses, caseState }): ProgressRow => {
    const resolved = Object.fromEntries(
      PROGRESS_STAGE_KEYS.map((key) => [
        key,
        stages[key].map(
          (d, index): ProgressStageDoc => ({
            id: d.id,
            status: d.status,
            // 伝票自身の担当者列がある工程はそれを優先し、無い工程は個別割当/工程の既定担当で補う
            assigneeName: d.assigneeEmployeeNumber
              ? nameOf(d.assigneeEmployeeNumber)
              : (resolveAssignee(root.kind, root.id, key)?.name ?? null),
            approval: approvalById.get(d.id) ?? null,
            ...completion[key][index],
          }),
        ),
      ]),
    ) as Record<ProgressStageKey, ProgressStageDoc[]>;

    const withAssignee = (next: { chain: "sales" | "purchase"; stageKey: ProgressStageKey }) => {
      const assignee = resolveAssignee(root.kind, root.id, next.stageKey);
      return { ...next, assigneeName: assignee?.name ?? null, source: assignee?.source ?? null };
    };
    const present = (key: ProgressStageKey) => stages[key].length > 0;
    const nextSteps = computeNextStages(root.kind, present).map(withAssignee);
    // REQ-013: 未起票の工程(失注の見積の案件は出さない)
    const unissuedSteps = computeUnissuedStages(root.kind, present, {
      quoteLost: root.kind === "quote" && stages.quote.some((d) => d.status === "LOST"),
    }).map(withAssignee);

    const assignments: ProgressRow["assignments"] = {};
    for (const a of caseAssignments) {
      if (a.rootKind === root.kind && a.rootId === root.id) {
        assignments[a.stageKey as ProgressStageKey] = { employeeNumber: a.employeeNumber, name: nameOf(a.employeeNumber) };
      }
    }

    return {
      rootKind: root.kind,
      rootId: root.id,
      partnerName: partnerId ? (partnerNames.get(partnerId) ?? null) : null,
      title,
      projectName: projectId ? (projectNames.get(projectId) ?? null) : null,
      stages: resolved,
      stageStatuses,
      caseState,
      nextSteps,
      unissuedSteps,
      assignments,
    };
  });
}
