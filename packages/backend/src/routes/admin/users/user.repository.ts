// src/routes/admin/users/user.repository.ts
import { D1Database } from "@cloudflare/workers-types";
import { drizzle } from "drizzle-orm/d1";
import { eq, count, and, lte, or, isNull, gte, like, sql, inArray, exists, type SQL } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { combineConditions } from "../../../platform/repository/search-conditions";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import { inJsonList } from "../../../platform/repository/in-json-list";
import { containsText } from "../../../platform/repository/text-search";
import { PaginationParams, toOffset } from "../../../platform/http/pagination";
import type { UserListQueryInput } from "./user.schema";

// 所属・権限(ロールと部門)の1件。入力は shared の userRelationSchema と同じ形
type UserRelationInput = { roleId: string; departmentId?: string | null };

export class UserRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  async countUsers(): Promise<number> {
    const result = await this.db.select({ value: count() }).from(schema.users);
    return result[0]?.value || 0;
  }

  // BUG-129: 指定したユーザーがシステム管理者(admin ロール)を持つか
  async hasAdminRole(userId: string): Promise<boolean> {
    const rows = await this.db
      .select({ userId: schema.userRoles.userId })
      .from(schema.userRoles)
      .where(and(eq(schema.userRoles.userId, userId), eq(schema.userRoles.roleId, "admin")))
      .limit(1);
    return rows.length > 0;
  }

  // BUG-129: 指定したユーザー以外に、有効なシステム管理者(admin ロール)が何人いるか
  async countOtherActiveAdmins(userId: string): Promise<number> {
    const result = await this.db
      .select({ value: sql<number>`count(distinct ${schema.userRoles.userId})` })
      .from(schema.userRoles)
      .innerJoin(schema.users, eq(schema.userRoles.userId, schema.users.id))
      .where(
        and(
          eq(schema.userRoles.roleId, "admin"),
          eq(schema.users.isActive, true),
          sql`${schema.userRoles.userId} <> ${userId}`,
        ),
      );
    return Number(result[0]?.value || 0);
  }

  async findById(id: string) {
    const result = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, id))
      .limit(1);
    return result[0] || null;
  }

  async findByEmployeeNumber(empNum: string) {
    const result = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.employeeNumber, empNum))
      .limit(1);
    return result[0] || null;
  }

  // 指定したメールアドレスのユーザー(無効なユーザーも含む。DB の UNIQUE 制約と同じ範囲で見る)
  async findByEmail(email: string) {
    const result = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);
    return result[0] || null;
  }

  // CSV の取込で、メールアドレスのユーザーをまとめて読む(IN 句は80件ずつ)
  async findByEmails(emails: string[]) {
    return fetchInChunks(emails, (chunk) =>
      this.db.select().from(schema.users).where(inArray(schema.users.email, chunk)),
    );
  }

  async findByActiveEmail(email: string) {
    const result = await this.db
      .select()
      .from(schema.users)
      .where(
        and(eq(schema.users.email, email), eq(schema.users.isActive, true)),
      )
      .limit(1);
    return result[0] || null;
  }

  async setupInitialAdmin(
    adminData: typeof schema.users.$inferInsert,
    roleDataAdmin: typeof schema.roles.$inferInsert,
    roleDataWorkflowAdmin: typeof schema.roles.$inferInsert, // 💡 追加
    userRoleData: typeof schema.userRoles.$inferInsert,
  ) {
    return await this.db.batch([
      // admin ロールと workflow_admin ロールの両方をマスタに登録
      this.db.insert(schema.roles).values(roleDataAdmin).onConflictDoNothing(),
      this.db
        .insert(schema.roles)
        .values(roleDataWorkflowAdmin)
        .onConflictDoNothing(),
      this.db.insert(schema.users).values(adminData),
      this.db.insert(schema.userRoles).values(userRoleData),
    ]);
  }

  /**
   * 一覧の絞り込み条件(SQL)。所属・権限は、ユーザーの所属・権限の行(user_roles)のどれかが条件に合えば一致する。
   * - 所属(departmentId): 今有効な部門に紐づく行(期限切れの部門は一致しない)
   * - 権限(roleId): 権限マスタに存在する行
   * 所属と権限はそれぞれ別々に判定する(同じ行である必要はない)。
   */
  buildUserListConditions(query: UserListQueryInput, now: Date): Array<SQL | undefined> {
    const conditions: Array<SQL | undefined> = [];
    const status = query.status || "active";
    if (status === "active") conditions.push(eq(schema.users.isActive, true));
    else if (status === "inactive") conditions.push(eq(schema.users.isActive, false));

    const employeeNumber = query.employeeNumber?.trim();
    if (employeeNumber) conditions.push(containsText(schema.users.employeeNumber, employeeNumber));

    const name = query.name?.trim();
    if (name) {
      conditions.push(
        (query.nameMode || "partial") === "exact"
          ? eq(schema.users.name, name)
          : containsText(schema.users.name, name),
      );
    }

    const email = query.email?.trim();
    if (email) {
      conditions.push(
        (query.emailMode || "partial") === "exact"
          ? eq(schema.users.email, email)
          : containsText(schema.users.email, email),
      );
    }

    // 候補検索: 従業員番号・氏名のどちらかに含まれる(他の条件と AND)
    const keyword = query.keyword?.trim();
    if (keyword) {
      conditions.push(
        or(containsText(schema.users.employeeNumber, keyword), containsText(schema.users.name, keyword)),
      );
    }

    if (query.departmentId) {
      const departmentId = query.departmentId;
      conditions.push(
        exists(
          this.db
            .select({ userId: schema.userRoles.userId })
            .from(schema.userRoles)
            .innerJoin(schema.roles, eq(schema.userRoles.roleId, schema.roles.id))
            .innerJoin(
              schema.departments,
              and(
                eq(schema.userRoles.departmentSurrogateId, schema.departments.surrogateId),
                lte(schema.departments.validFrom, now),
                or(isNull(schema.departments.validTo), gte(schema.departments.validTo, now)),
              ),
            )
            .where(and(eq(schema.userRoles.userId, schema.users.id), eq(schema.departments.id, departmentId))),
        ),
      );
    }

    if (query.roleId) {
      const roleId = query.roleId;
      conditions.push(
        exists(
          this.db
            .select({ userId: schema.userRoles.userId })
            .from(schema.userRoles)
            .innerJoin(schema.roles, eq(schema.userRoles.roleId, schema.roles.id))
            .where(and(eq(schema.userRoles.userId, schema.users.id), eq(schema.userRoles.roleId, roleId))),
        ),
      );
    }
    return conditions;
  }

  /** 絞り込み後のユーザーの件数(ページ分割の total) */
  async countFilteredUsers(conditions: Array<SQL | undefined>): Promise<number> {
    const result = await this.db
      .select({ value: count() })
      .from(schema.users)
      .where(combineConditions(conditions));
    return result[0]?.value || 0;
  }

  /**
   * 絞り込んだユーザーの行。orderBy は並び替え(未指定なら挿入順)、params があれば LIMIT/OFFSET でページを切る
   */
  async fetchFilteredUsers(conditions: Array<SQL | undefined>, orderBy?: SQL[], params?: PaginationParams) {
    const base = this.db
      .select()
      .from(schema.users)
      .where(combineConditions(conditions));
    const sorted = orderBy ? base.orderBy(...orderBy) : base;
    return await (params ? sorted.limit(params.limit).offset(toOffset(params)) : sorted);
  }

  /** 従業員番号の一覧(by-ids)の行。状態は問わない。件数の上限は route で検査する */
  async findByEmployeeNumberList(employeeNumbers: string[]) {
    if (employeeNumbers.length === 0) return [];
    return await this.db
      .select()
      .from(schema.users)
      .where(inJsonList(schema.users.employeeNumber, employeeNumbers))
      .orderBy(sql`rowid`);
  }

  /**
   * 所属・権限の行。userIds を渡すと、そのユーザーの行だけを読む(ページ分割の時。件数が多い全件読みは渡さない)
   */
  async fetchUserMatrixRelations(now: Date, userIds?: string[]) {
    if (userIds !== undefined && userIds.length === 0) return [];
    return await this.db
      .select({
        userId: schema.userRoles.userId,
        roleId: schema.roles.id,
        roleName: schema.roles.name,
        departmentId: schema.departments.id,
        departmentName: schema.departments.name,
      })
      .from(schema.userRoles)
      .innerJoin(schema.roles, eq(schema.userRoles.roleId, schema.roles.id))
      .leftJoin(
        schema.departments,
        and(
          eq(
            schema.userRoles.departmentSurrogateId,
            schema.departments.surrogateId,
          ),
          lte(schema.departments.validFrom, now),
          or(
            isNull(schema.departments.validTo),
            gte(schema.departments.validTo, now),
          ),
        ),
      )
      .where(userIds !== undefined ? inJsonList(schema.userRoles.userId, userIds) : undefined);
  }

  // TSK-016: CSV の取込で、社員番号のユーザーをまとめて読む(IN 句は80件ずつ)
  async findByEmployeeNumbers(employeeNumbers: string[]) {
    return fetchInChunks(employeeNumbers, (chunk) =>
      this.db.select().from(schema.users).where(inArray(schema.users.employeeNumber, chunk)),
    );
  }

  // TSK-016: CSV の取込で、今有効な部門をまとめて読む(findActiveDepartmentSurrogateId と同じ条件。部門の番号 → 内部ID)
  async findActiveDepartmentSurrogateIds(deptIds: string[], now: Date): Promise<Map<string, string>> {
    const rows = await fetchInChunks(deptIds, (chunk) =>
      this.db
        .select()
        .from(schema.departments)
        .where(
          and(
            inArray(schema.departments.id, chunk),
            lte(schema.departments.validFrom, now),
            or(isNull(schema.departments.validTo), gte(schema.departments.validTo, now)),
          ),
        ),
    );
    const result = new Map<string, string>();
    for (const row of rows) if (!result.has(row.id)) result.set(row.id, row.surrogateId);
    return result;
  }

  async findActiveDepartmentSurrogateId(
    deptId: string,
    now: Date,
  ): Promise<string | null> {
    const activeDept = await this.db
      .select()
      .from(schema.departments)
      .where(
        and(
          eq(schema.departments.id, deptId),
          lte(schema.departments.validFrom, now),
          or(
            isNull(schema.departments.validTo),
            gte(schema.departments.validTo, now),
          ),
        ),
      )
      .limit(1);
    return activeDept[0]?.surrogateId || null;
  }

  async createUser(userData: typeof schema.users.$inferInsert, relations: UserRelationInput[], now: Date) {
    await this.db.insert(schema.users).values(userData);
    if (relations && relations.length > 0) {
      await this.insertUserRelations(userData.id, relations, now);
    }
  }

  // TSK-016: activeDeptSurrogateIds(findActiveDepartmentSurrogateIds の結果)を渡すと、部門を DB から読まない
  async insertUserRelations(userId: string, relations: UserRelationInput[], now: Date, activeDeptSurrogateIds?: Map<string, string>) {
    if (!relations || !Array.isArray(relations) || relations.length === 0)
      return;

    for (const rel of relations) {
      if (!rel || !rel.roleId) continue;

      let deptSurrogateId: string | null = null;

      // departmentIdが存在する場合のみ検索を実施（undefined対策）
      if (rel.roleId !== "admin" && rel.departmentId) {
        deptSurrogateId = activeDeptSurrogateIds
          ? (activeDeptSurrogateIds.get(rel.departmentId) ?? null)
          : await this.findActiveDepartmentSurrogateId(rel.departmentId, now);
      }

      await this.db
        .insert(schema.userRoles)
        .values({
          userId,
          roleId: rel.roleId,
          departmentSurrogateId: deptSurrogateId,
        })
        .onConflictDoNothing();
    }
  }

  async updateUserProfile(
    userId: string,
    updateData: Partial<typeof schema.users.$inferInsert>,
    relations: UserRelationInput[],
    now: Date,
  ) {
    // BUG-049: ユーザーの更新と、役割(権限)の入れ替え(全削除→登録し直し)は1回の batch で書き込む。
    // 以前は1つずつ書き込んでいたため、役割を消した後に失敗すると、そのユーザーの権限が無くなっていた
    const tx = recordWritesForBatch(this, this.db);
    await tx.db
      .update(schema.users)
      .set(updateData)
      .where(eq(schema.users.id, userId));
    await tx.db
      .delete(schema.userRoles)
      .where(eq(schema.userRoles.userId, userId));
    await tx.repo.insertUserRelations(userId, relations, now);
    await tx.commit();
  }

  async suspendUser(userId: string) {
    return await this.db.batch([
      this.db
        .update(schema.users)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(schema.users.id, userId)),
      this.db
        .delete(schema.userRoles)
        .where(eq(schema.userRoles.userId, userId)),
    ]);
  }

  async purgeUser(userId: string) {
    const rolesCount = await this.db
      .select({ value: count() })
      .from(schema.userRoles)
      .where(eq(schema.userRoles.userId, userId));

    if ((rolesCount[0]?.value || 0) > 0) {
      throw new Error("HAS_RELATIONS_REMAINING");
    }

    await this.db
      .delete(schema.userRoles)
      .where(eq(schema.userRoles.userId, userId));
    try {
      await this.db.run(
        sql`DELETE FROM user_departments WHERE user_id = ${userId}`,
      );
    } catch (_) {}
    await this.db.delete(schema.users).where(eq(schema.users.id, userId));
  }

  async updatePassword(userId: string, hashedPassword: string) {
    await this.db
      .update(schema.users)
      .set({ passwordHash: hashedPassword, updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
  }

  async upsertUserForBulk(
    employeeNumber: string,
    email: string,
    name: string,
    passwordRaw: string,
    clearedUserIds: Set<string>,
    now: Date,
    // 追加要望B: CSVにSlack列がある場合のみ渡す(旧形式CSVでは undefined = 既存の値を変更しない)。
    // REQ-004: OTP の列がある場合は loginOtpEnabled も渡す
    slack?: { slackUserId: string | null; notificationChannel: "email" | "slack"; loginOtpEnabled?: boolean },
    // TSK-016: 既存のユーザー(まとめて読んだもの。無ければ null)を渡すと、DB から読まない
    knownUser?: { id: string } | null,
  ): Promise<string> {
    const existingUser = knownUser !== undefined ? knownUser : await this.findByEmployeeNumber(employeeNumber);
    let uid: string;

    if (existingUser) {
      uid = existingUser.id;
      await this.db
        .update(schema.users)
        .set({ email, name, updatedAt: now, ...(slack ?? {}) })
        .where(eq(schema.users.id, uid));

      if (!clearedUserIds.has(uid)) {
        await this.db
          .delete(schema.userRoles)
          .where(eq(schema.userRoles.userId, uid));
        clearedUserIds.add(uid);
      }
    } else {
      uid = crypto.randomUUID();
      const hash = await import("../../../platform/auth/crypto").then((m) =>
        m.hashPassword(passwordRaw || "Initial1234"),
      );
      await this.db.insert(schema.users).values({
        id: uid,
        employeeNumber,
        email,
        name,
        passwordHash: hash,
        isActive: true,
        ...(slack ?? {}),
        createdAt: now,
        updatedAt: now,
      });
      clearedUserIds.add(uid);
    }
    return uid;
  }
}
