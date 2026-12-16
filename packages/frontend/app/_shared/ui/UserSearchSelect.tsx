"use client";

// ユーザーを候補検索で選ぶ欄(MasterSearchSelect のユーザー版)。値は従業員番号(employeeNumber)。
// 候補は GET /api/users の keyword 検索(有効なユーザーが既定)。部署(departmentId)・ロール(roleId)で絞れる。
// 表示名は「氏名(社員番号)」。選択中の名前は GET /api/users/by-ids を従業員番号で読む(useUserNames と同じ読み込み)。
import { MasterSearchSelect, MASTER_SEARCH_LIMIT, type MasterSearchSelectProps } from "./MasterSearchSelect";
import type { UserListRow } from "../types/master-rows";
import { USER_BY_IDS_PATH, userEmployeeNumberKey } from "../hooks/use-master-names";

/** 候補の状態: "active"(有効のみ・既定) または "all"(すべての状態) */
export type UserSearchStatus = "active" | "all";

export interface UserSearchFilters {
  status?: UserSearchStatus;
  /** 部署の ID で絞る(空・省略時は絞らない) */
  departmentId?: string;
  /** ロールの ID で絞る(空・省略時は絞らない) */
  roleId?: string;
}

export type UserSearchSelectProps = Omit<
  MasterSearchSelectProps<UserListRow>,
  "searchUrl" | "byIdsBaseUrl" | "getId" | "getLabel" | "isCandidate"
> &
  UserSearchFilters;

/** 表示名: 「氏名(社員番号)」 */
export function userLabel(row: UserListRow): string {
  return `${row.name}(${row.employeeNumber})`;
}

/** 候補の一覧の URL(page は 1 始まり。keyword が空なら絞り込まない。並びは従業員番号の昇順) */
export function userSearchUrl(keyword: string, filters: UserSearchFilters = {}, page: number = 1): string {
  const { status = "active", departmentId, roleId } = filters;
  const params = new URLSearchParams({
    keyword,
    status,
    page: String(page),
    limit: String(MASTER_SEARCH_LIMIT),
    sortBy: "employeeNumber",
    sortOrder: "asc",
  });
  if (departmentId) params.set("departmentId", departmentId);
  if (roleId) params.set("roleId", roleId);
  return `/api/users?${params.toString()}`;
}

export function UserSearchSelect({ status = "active", departmentId, roleId, placeholder = "社員番号・氏名で検索", ...rest }: UserSearchSelectProps) {
  return (
    <MasterSearchSelect<UserListRow>
      {...rest}
      placeholder={placeholder}
      getId={userEmployeeNumberKey}
      getLabel={userLabel}
      searchUrl={(keyword, page) => userSearchUrl(keyword, { status, departmentId, roleId }, page)}
      byIdsBaseUrl={USER_BY_IDS_PATH}
    />
  );
}
