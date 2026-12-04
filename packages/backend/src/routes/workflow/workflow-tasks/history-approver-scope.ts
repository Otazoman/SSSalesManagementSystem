import { WorkflowTasksRepository } from "./workflow-tasks.repository";
import type { AppDb } from "../../../platform/db/create-db";

// 申請履歴・承認待ちの一覧で、ログインユーザーが承認者として解決されるかを判定する処理(部署の判定)
// getPrimaryDepartmentId / resolveApprovers と同じ「user_roles の先頭の行」の部署を、ユーザーごとに返す
export async function loadFirstDepartmentByUser(
  db: AppDb,
  userIds: string[],
): Promise<Map<string, string | null>> {
  const rows = await WorkflowTasksRepository.getUserRolesByUserIds(db, userIds);
  const firstDept = new Map<string, string | null>();
  for (const row of rows) {
    if (!firstDept.has(row.userId)) firstDept.set(row.userId, row.departmentSurrogateId || null);
  }
  return firstDept;
}

/**
 * WorkflowEngine.resolveApprovers(db, applicantId, roleId, deptSurrogateId) の結果にログインユーザーが
 * 含まれるかを、ログインユーザーのロール(user_roles の行)から計算する。
 * deptSurrogateId には、resolveApprovers と同じく「段の部署 → 申請の部署 → 申請者の先頭の所属」の順で
 * 決めた部署を渡す(無ければ null)。resolveApprovers は有効なユーザーだけを返すため、無効なら false。
 */
export function isResolvedApprover(params: {
  myUserRoles: Array<{ roleId: string; departmentSurrogateId: string | null }>;
  loginUserActive: boolean;
  roleId: string;
  deptSurrogateId: string | null;
}): boolean {
  const { myUserRoles, loginUserActive, roleId, deptSurrogateId } = params;
  if (!loginUserActive) return false;
  return myUserRoles.some(
    (ur) =>
      ur.roleId === roleId &&
      (!deptSurrogateId ||
        ur.departmentSurrogateId === deptSurrogateId ||
        ur.departmentSurrogateId === null),
  );
}
