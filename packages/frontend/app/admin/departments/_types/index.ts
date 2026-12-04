// 部署マスタの型は packages/shared/src/master/departments.ts(Backend の応答の定義から作る)を使う
import type { DepartmentRecord } from "shared/master/departments";

export type { DepartmentRecord };

export interface DepartmentTreeNode extends DepartmentRecord {
  children: DepartmentTreeNode[];
}

export type FilterStatus = "active" | "inactive" | "all";

export interface DepartmentFormState {
  deptId: string;
  deptName: string;
  deptParent: string;
  deptMemo: string;
  deptValidFrom: string;
  deptValidTo: string;
}
