import { drizzle } from "drizzle-orm/d1";
import { eq, and, count, inArray } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { GetAccountsQuery } from "./accounts.schema";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import {
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";
import { combineConditions } from "../../../platform/repository/search-conditions";
import { PaginationParams, toOffset } from "../../../platform/http/pagination";
import { buildOrderBy, SortQuery } from "../../../platform/http/sort";
import { containsText, startsWithText } from "../../../platform/repository/text-search";
import type { AppContext } from "../../../platform/http/app-context";
import { LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";

// ヘッダクリックソート(追加要望D)の許可カラム
const ACCOUNTS_SORT_COLUMNS = {
  code: schema.accounts.code,
  name: schema.accounts.name,
  status: schema.accounts.status,
  externalMappingCode: schema.accounts.externalMappingCode,
  memo: schema.accounts.memo,
};

export type AccountRecord = typeof schema.accounts.$inferSelect;
export type NewAccountRecord = typeof schema.accounts.$inferInsert;

export class AccountsRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  static fromDb(db: ReturnType<typeof drizzle<typeof schema>>): AccountsRepository {
    const repo = Object.create(AccountsRepository.prototype) as AccountsRepository;
    repo.db = db;
    return repo;
  }

  async getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  private buildConditions(query: GetAccountsQuery) {
    const conditions = [];
    if (query.code)
      conditions.push(startsWithText(schema.accounts.code, query.code));
    if (query.name)
      conditions.push(containsText(schema.accounts.name, query.name));
    if (query.status && query.status !== "all")
      conditions.push(eq(schema.accounts.status, query.status));
    return conditions;
  }

  async findMany(
    query: GetAccountsQuery,
    sort: SortQuery = {},
    limit?: number,
  ): Promise<AccountRecord[]> {
    const orderBy = buildOrderBy(sort, ACCOUNTS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.accounts)
      .where(combineConditions(this.buildConditions(query)));
    const listQuery = orderBy ? base.orderBy(...orderBy) : base;
    // PERF-14: CSV 出力だけ件数を絞る(limit 指定が無い時は従来どおり全件)
    return await (limit === undefined ? listQuery : listQuery.limit(limit));
  }

  async findManyPage(
    query: GetAccountsQuery,
    params: PaginationParams,
    sort: SortQuery = {},
  ): Promise<AccountRecord[]> {
    const orderBy = buildOrderBy(sort, ACCOUNTS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.accounts)
      .where(combineConditions(this.buildConditions(query)));
    const q = orderBy ? base.orderBy(...orderBy) : base;
    return await q.limit(params.limit).offset(toOffset(params));
  }

  async countMany(query: GetAccountsQuery): Promise<number> {
    const result = await this.db
      .select({ value: count() })
      .from(schema.accounts)
      .where(combineConditions(this.buildConditions(query)));
    return result[0]?.value || 0;
  }

  async findByCode(code: string): Promise<AccountRecord | null> {
    const result = await this.db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.code, code))
      .limit(1);
    return result[0] || null;
  }

  async insert(record: NewAccountRecord): Promise<void> {
    await this.db.insert(schema.accounts).values(record);
  }

  async update(code: string, record: Partial<NewAccountRecord>): Promise<void> {
    await this.db
      .update(schema.accounts)
      .set(record)
      .where(eq(schema.accounts.code, code));
  }

  async delete(code: string): Promise<void> {
    await this.db.delete(schema.accounts).where(eq(schema.accounts.code, code));
  }

  async updateStatus(
    code: string,
    status: string,
    opId: string,
    now: Date,
  ): Promise<void> {
    await this.db
      .update(schema.accounts)
      .set({ status, updatedBy: opId, updatedAt: now })
      .where(eq(schema.accounts.code, code));
  }

  // TSK-023: CSV 取込(承認 ON)の事前確認。既存の科目の状態(code → status)を、IN 句を分けて読む
  async findStatusesByCodes(codes: string[]): Promise<Map<string, string | null>> {
    const rows = await fetchInChunks(codes, (chunk) =>
      this.db
        .select({ code: schema.accounts.code, status: schema.accounts.status })
        .from(schema.accounts)
        .where(inArray(schema.accounts.code, chunk)),
    );
    return new Map(rows.map((r) => [r.code, r.status]));
  }

  // TSK-023: 承認申請中(PENDING)の科目のコードを返す(科目の承認の対象IDは科目コード)
  async findPendingApprovalCodes(codes: string[]): Promise<Set<string>> {
    return await findPendingApprovalTargetIds(this.db, "master_accounts", codes);
  }

  // TSK-023: 承認の履歴(承認済み・変更/停止/削除の申請)がある科目のコードを返す
  async findApprovalHistoryCodes(codes: string[]): Promise<Set<string>> {
    return await findApprovalHistoryBlockedTargetIds(this.db, "master_accounts", codes);
  }

  async bulkUpsert(
    records: Array<{
      code: string;
      name: string;
      externalMappingCode: string | null;
      status: string;
      memo: string | null;
      opId: string;
    }>,
  ): Promise<number> {
    // TSK-016: 1行ずつではなく、全行を1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const statements = [];
    for (const item of records) {
      statements.push(this.db
        .insert(schema.accounts)
        .values({
          code: item.code,
          name: item.name,
          externalMappingCode: item.externalMappingCode,
          status: item.status,
          memo: item.memo,
          createdBy: item.opId,
          createdAt: new Date(),
          updatedBy: item.opId,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.accounts.code,
          set: {
            name: item.name,
            externalMappingCode: item.externalMappingCode,
            memo: item.memo,
            updatedBy: item.opId,
            updatedAt: new Date(),
          },
        }));
    }
    if (statements.length > 0) await this.db.batch(statements as [(typeof statements)[number], ...typeof statements]);
    return statements.length;
  }
}
