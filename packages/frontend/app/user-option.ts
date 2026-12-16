// 担当者を1人だけ読んだ行(by-ids・候補の選択)から、所属部署の名前を出す(PERF-15)。
// 以前は全ユーザーを読んで部署名を作っていた(ユーザーマスタの userMaster)。その計算を1人分に変えたもの。
import type { UserListRow } from "./_shared/types/master-rows";

/** 部署名付きの担当者(見積・受注・売上などの UserOption と同じ形) */
export interface UserWithDepartments {
  id: string;
  name: string;
  employeeNumber: string;
  departments: string[];
  relations: { departmentId?: string }[];
}

/** 所属の部署名(部署マスタで名前を引く。全社共通は「全社共通」。引けなければ空) */
export function userDepartmentNames(row: UserListRow, departments: readonly { id: string; name: string }[]): string[] {
  const names = (row.relations ?? [])
    .map((r) => {
      if (!r.departmentId) return "全社共通";
      const dept = departments.find((d) => d.id === r.departmentId);
      return dept ? dept.name : "";
    })
    .filter(Boolean);
  return names.length > 0 ? names : [""];
}

/** 1人分の行に、部署名(departments)を付けた形にする(見積・受注などの部署の自動セットに使う)。UserOption の形 */
export function toUserOption(
  row: UserListRow,
  departments: readonly { id: string; name: string }[],
): UserWithDepartments {
  return {
    id: row.id,
    name: row.name,
    employeeNumber: row.employeeNumber,
    departments: userDepartmentNames(row, departments),
    // 所属の部署 ID(null は無し。UserOption の形にそろえる)
    relations: (row.relations ?? []).map((r) => ({ departmentId: r.departmentId ?? undefined })),
  };
}
