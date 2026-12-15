import { drizzle } from "drizzle-orm/d1";
import { eq, and, count, inArray } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { ProjectListQuery as GetProjectsQuery } from "./projects.schema";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import {
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";
import { combineConditions } from "../../../platform/repository/search-conditions";
import { PaginationParams, toOffset } from "../../../platform/http/pagination";
import { buildOrderBy, SortQuery } from "../../../platform/http/sort";
import { containsText } from "../../../platform/repository/text-search";
import type { AppContext } from "../../../platform/http/app-context";
import { LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";

// ヘッダクリックソート(追加要望D)の許可カラム
const PROJECTS_SORT_COLUMNS = {
  id: schema.projects.id,
  name: schema.projects.name,
  status: schema.projects.status,
  startDate: schema.projects.startDate,
  endDate: schema.projects.endDate,
};

export type ProjectRecord = typeof schema.projects.$inferSelect;
export type NewProjectRecord = typeof schema.projects.$inferInsert;

export class ProjectsRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  static fromDb(db: ReturnType<typeof drizzle<typeof schema>>): ProjectsRepository {
    const repo: ProjectsRepository = Object.create(ProjectsRepository.prototype);
    repo.db = db;
    return repo;
  }

  async getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  private buildConditions(query: GetProjectsQuery) {
    const conditions = [];
    if (query.id) conditions.push(containsText(schema.projects.id, query.id));
    if (query.name) conditions.push(containsText(schema.projects.name, query.name));
    if (query.status && query.status !== "all")
      conditions.push(eq(schema.projects.status, query.status));
    return conditions;
  }

  async findMany(query: GetProjectsQuery, sort: SortQuery = {}, limit?: number): Promise<ProjectRecord[]> {
    const orderBy = buildOrderBy(sort, PROJECTS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.projects)
      .where(combineConditions(this.buildConditions(query)));
    const listQuery = orderBy ? base.orderBy(...orderBy) : base;
    // PERF-14: CSV 出力だけ件数を絞る(limit 指定が無い時は従来どおり全件)
    return await (limit === undefined ? listQuery : listQuery.limit(limit));
  }

  async findManyPage(
    query: GetProjectsQuery,
    params: PaginationParams,
    sort: SortQuery = {},
  ): Promise<ProjectRecord[]> {
    const orderBy = buildOrderBy(sort, PROJECTS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.projects)
      .where(combineConditions(this.buildConditions(query)));
    const q = orderBy ? base.orderBy(...orderBy) : base;
    return await q.limit(params.limit).offset(toOffset(params));
  }

  async countMany(query: GetProjectsQuery): Promise<number> {
    const result = await this.db
      .select({ value: count() })
      .from(schema.projects)
      .where(combineConditions(this.buildConditions(query)));
    return result[0]?.value || 0;
  }

  async findById(id: string): Promise<ProjectRecord | null> {
    const result = await this.db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.id, id))
      .limit(1);
    return result[0] || null;
  }

  async insert(record: NewProjectRecord): Promise<void> {
    await this.db.insert(schema.projects).values(record);
  }

  async update(id: string, record: Partial<NewProjectRecord>): Promise<void> {
    await this.db.update(schema.projects).set(record).where(eq(schema.projects.id, id));
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(schema.projects).where(eq(schema.projects.id, id));
  }

  // TSK-023: CSV 取込(承認 ON)の事前確認。既存の行の状態(id → status)を、IN 句を分けて読む
  async findStatusesByIds(ids: string[]): Promise<Map<string, string | null>> {
    const rows = await fetchInChunks(ids, (chunk) =>
      this.db
        .select({ id: schema.projects.id, status: schema.projects.status })
        .from(schema.projects)
        .where(inArray(schema.projects.id, chunk)),
    );
    return new Map(rows.map((r) => [r.id, r.status]));
  }

  // TSK-023: 承認申請中(PENDING)の行の id を返す
  async findPendingApprovalIds(ids: string[]): Promise<Set<string>> {
    return await findPendingApprovalTargetIds(this.db, "master_projects", ids);
  }

  // TSK-023: 承認の履歴(承認済み・変更/停止/削除の申請)がある行の id を返す
  async findApprovalHistoryIds(ids: string[]): Promise<Set<string>> {
    return await findApprovalHistoryBlockedTargetIds(this.db, "master_projects", ids);
  }

  async bulkUpsert(
    records: Array<{
      id: string;
      name: string;
      memo: string | null;
      startDate: Date | null;
      endDate: Date | null;
      status: string;
      opId: string;
      now: Date;
    }>,
  ): Promise<number> {
    // TSK-016: 1行ずつではなく、全行を1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const statements = [];
    for (const item of records) {
      statements.push(this.db
        .insert(schema.projects)
        .values({
          id: item.id,
          name: item.name,
          memo: item.memo,
          startDate: item.startDate,
          endDate: item.endDate,
          status: item.status,
          createdBy: item.opId,
          createdAt: item.now,
          updatedBy: item.opId,
          updatedAt: item.now,
        })
        .onConflictDoUpdate({
          target: schema.projects.id,
          set: {
            name: item.name,
            memo: item.memo,
            startDate: item.startDate,
            endDate: item.endDate,
            status: item.status,
            updatedBy: item.opId,
            updatedAt: item.now,
          },
        }));
    }
    if (statements.length > 0) await this.db.batch(statements as [(typeof statements)[number], ...typeof statements]);
    return statements.length;
  }
}
