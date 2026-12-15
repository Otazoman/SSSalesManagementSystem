import { UserRepository } from "./user.repository";
import { sql, type SQL } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { buildOrderBy } from "../../../platform/http/sort";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import type { UserListQueryInput } from "./user.schema";

// ヘッダクリックソート(追加要望D)の許可カラム。SQL の ORDER BY に使う(従来どおり許可外のキーは無視する)
const USERS_SORT_COLUMNS = {
  employeeNumber: schema.users.employeeNumber,
  name: schema.users.name,
  email: schema.users.email,
  isActive: schema.users.isActive,
};

type UserRow = typeof schema.users.$inferSelect;
type MatrixRelation = Awaited<ReturnType<UserRepository["fetchUserMatrixRelations"]>>[number];

// ユーザーの一覧・検索(読み取りのみ)。画面の一覧・ページ分割・CSV の出力が、この処理を使う
// 絞り込み・並び替え・ページ分割は SQL で行う。並び替えの同値の並びは挿入順(rowid 順)のまま
export class UserListService {
  constructor(private repo: UserRepository) {}

  /** 並び替えの ORDER BY(同値の時は挿入順。従来の JS 側の安定ソートと同じ並び) */
  private orderBy(query: UserListQueryInput): SQL[] {
    const sortClauses = buildOrderBy({ sortBy: query.sortBy, sortOrder: query.sortOrder }, USERS_SORT_COLUMNS) ?? [];
    return [...sortClauses, sql`rowid`];
  }

  /** 行に所属・権限マトリクスを付けて、一覧の1件の形にする */
  private toListItems(rawUsers: UserRow[], matrixRels: MatrixRelation[]) {
    return rawUsers.map((u) => {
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
    });
  }

  // 全件(page/limit 未指定・CSV の出力)。所属・権限は全件分を読む
  async getUserList(query: UserListQueryInput) {
    const now = new Date();
    const conditions = this.repo.buildUserListConditions(query, now);
    const rawUsers = await this.repo.fetchFilteredUsers(conditions, this.orderBy(query));
    const matrixRels = await this.repo.fetchUserMatrixRelations(now);
    return this.toListItems(rawUsers, matrixRels);
  }

  // ページ分割(page/limit 指定時)。total は絞り込み後の件数、所属・権限はそのページのユーザー分だけ読む
  async getUserListPage(query: UserListQueryInput, params: PaginationParams) {
    const now = new Date();
    const conditions = this.repo.buildUserListConditions(query, now);
    const [total, rawUsers] = await Promise.all([
      this.repo.countFilteredUsers(conditions),
      this.repo.fetchFilteredUsers(conditions, this.orderBy(query), params),
    ]);
    const matrixRels = await this.repo.fetchUserMatrixRelations(now, rawUsers.map((u) => u.id));
    const data = this.toListItems(rawUsers, matrixRels);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  // 従業員番号の一括取得(by-ids)。一覧と同じ形・状態は問わない
  async getUsersByEmployeeNumbers(employeeNumbers: string[]) {
    const now = new Date();
    const rawUsers = await this.repo.findByEmployeeNumberList(employeeNumbers);
    const matrixRels = await this.repo.fetchUserMatrixRelations(now, rawUsers.map((u) => u.id));
    return this.toListItems(rawUsers, matrixRels);
  }
}
