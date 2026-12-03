// ユーザーの型は packages/shared/src/admin/users.ts(Backend の応答の定義から作る)を使う
export type { BelongRelation, UserRecord } from "shared/admin/users";

export interface DepartmentRecord {
  id: string;
  name: string;
  surrogateId?: string;
}

export interface RoleRecord {
  id: string;
  name: string;
  description: string;
}
