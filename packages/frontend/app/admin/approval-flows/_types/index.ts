import type {
  ApprovalFlowRecord as SharedApprovalFlowRecord,
  ApprovalFlowStepRecord,
} from "shared/admin/approval-flows";

// 承認フローの型は packages/shared/src/admin/approval-flows.ts(Backend の応答の定義から作る)を使う
export type FlowStep = ApprovalFlowStepRecord;

export interface DepartmentOption {
  surrogateId: string;
  id: string;
  name: string;
  validFrom: string;
  validTo: string | null;
}

export type ApprovalFlowRecord = SharedApprovalFlowRecord;

export interface RoleRecord {
  id: string;
  name: string;
}

export interface ScreenRecord {
  resource: string;
  name: string;
  category: string;
}

export interface BuilderStep {
  approverRoleId: string;
  targetDepartmentSurrogateId: string | null;
  stepName: string | null;
  memo: string;
}
