import { UserRepository } from "./user.repository";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { containsText } from "../../../platform/repository/text-search";
import { applyInMemorySort } from "../../../platform/http/sort";
import { PaginationParams, toOffset, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import type { UserListQueryInput } from "./user.schema";

// ヘッダクリックソート(追加要望D)の許可カラム。所属・権限マトリクス結合後のJSオブジェクト向けなのでSQLではなくaccessor
const USERS_SORT_COLUMNS: Record<string, (u: { employeeNumber: string; name: string; email: string; isActive: boolean }) => unknown> = {
  employeeNumber: (u) => u.employeeNumber,
  name: (u) => u.name,
  email: (u) => u.email,
  isActive: (u) => u.isActive,
};

// ユーザーの一覧・検索(読み取りのみ)。画面の一覧と CSV の出力の両方がこの処理を使う
export class UserListService {
  constructor(private repo: UserRepository) {}

  async getUserList(query: UserListQueryInput) {
    const now = new Date();
    const status = query.status || "active";
    const searchEmpNum = query.employeeNumber?.trim();
    const searchName = query.name?.trim();
    const searchNameMode = query.nameMode || "partial";
    const searchEmail = query.email?.trim();
    const searchEmailMode = query.emailMode || "partial";

    const conditions = [];
    if (status === "active") conditions.push(eq(schema.users.isActive, true));
    else if (status === "inactive")
      conditions.push(eq(schema.users.isActive, false));

    if (searchEmpNum)
      conditions.push(containsText(schema.users.employeeNumber, searchEmpNum));

    if (searchName) {
      conditions.push(
        searchNameMode === "exact"
          ? eq(schema.users.name, searchName)
          : containsText(schema.users.name, searchName),
      );
    }

    if (searchEmail) {
      conditions.push(
        searchEmailMode === "exact"
          ? eq(schema.users.email, searchEmail)
          : containsText(schema.users.email, searchEmail),
      );
    }

    const rawUsers = await this.repo.fetchFilteredUsers(conditions);
    const matrixRels = await this.repo.fetchUserMatrixRelations(now);

    const filtered = rawUsers
      .map((u) => {
        const myRels = matrixRels.filter((r) => r.userId === u.id);
        const mappedRelations = myRels.map((r) => ({
          departmentId: r.departmentId || null,
          departmentName:
            r.departmentName ||
            (r.roleId === "admin" || r.roleId === "workflow_admin"
              ? "全社共通"
              : "名称未設定"),
          roleId: r.roleId,
          roleName: r.roleName,
        }));

        return {
          id: u.id,
          employeeNumber: u.employeeNumber,
          name: u.name,
          email: u.email,
          isActive: u.isActive,
          slackUserId: u.slackUserId ?? null,
          notificationChannel: u.notificationChannel ?? "email",
          loginOtpEnabled: Boolean(u.loginOtpEnabled),
          relations: mappedRelations,
        };
      })
      .filter((user) => {
        if (
          query.departmentId &&
          !user.relations.some((r) => r.departmentId === query.departmentId)
        ) {
          return false;
        }
        if (
          query.roleId &&
          !user.relations.some((r) => r.roleId === query.roleId)
        ) {
          return false;
        }
        return true;
      });

    return applyInMemorySort(
      filtered,
      { sortBy: query.sortBy, sortOrder: query.sortOrder },
      USERS_SORT_COLUMNS,
    );
  }

  // department/role条件がSQLでなくJS側フィルタのため、全件取得後にin-memoryでページ分割する
  async getUserListPage(query: UserListQueryInput, params: PaginationParams) {
    const all = await this.getUserList(query);
    const start = toOffset(params);
    const data = all.slice(start, start + params.limit);
    return buildListResponse(data, buildPaginationMeta(params, all.length));
  }
}
