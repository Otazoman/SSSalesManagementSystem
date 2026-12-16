import { drizzle } from "drizzle-orm/d1";
import { eq, and, or, count, inArray } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { GetLocationsQuery } from "./locations.schema";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { combineConditions } from "../../../platform/repository/search-conditions";
import { PaginationParams, toOffset } from "../../../platform/http/pagination";
import { buildOrderBy, SortQuery } from "../../../platform/http/sort";
import { containsText } from "../../../platform/repository/text-search";
import { inJsonList } from "../../../platform/repository/in-json-list";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import type { AppContext } from "../../../platform/http/app-context";
import { LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";

// ヘッダクリックソート(追加要望D)の許可カラム
const LOCATIONS_SORT_COLUMNS = {
  id: schema.locations.id,
  warehouseId: schema.locations.warehouseId,
  name: schema.locations.name,
  status: schema.locations.status,
  memo: schema.locations.memo,
};

export type LocationRecord = typeof schema.locations.$inferSelect;
export type NewLocationRecord = typeof schema.locations.$inferInsert;

export class LocationsRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  /**
   * 既にDrizzle化済みのdbインスタンスから構築する(workflow-engine/target-adapters等、
   * raw D1Databaseではなくワークフロー共通の既存db(AppDb)しか持たない文脈向け)。
   */
  static fromDb(
    db: ReturnType<typeof drizzle<typeof schema>>,
  ): LocationsRepository {
    const repo: LocationsRepository = Object.create(LocationsRepository.prototype);
    repo.db = db;
    return repo;
  }

  async getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  private buildConditions(query: GetLocationsQuery) {
    const conditions = [];
    // 候補検索: ロケーションID・ロケーション名のどちらかに含まれる(他の条件と AND)
    const keyword = query.keyword?.trim();
    if (keyword)
      conditions.push(
        or(containsText(schema.locations.id, keyword), containsText(schema.locations.name, keyword)),
      );
    if (query.id) conditions.push(containsText(schema.locations.id, query.id));
    if (query.warehouseId)
      conditions.push(eq(schema.locations.warehouseId, query.warehouseId));
    if (query.name)
      conditions.push(containsText(schema.locations.name, query.name));
    if (query.status && query.status !== "all")
      conditions.push(eq(schema.locations.status, query.status));
    return conditions;
  }

  async findMany(
    query: GetLocationsQuery,
    sort: SortQuery = {},
    limit?: number,
  ): Promise<LocationRecord[]> {
    const orderBy = buildOrderBy(sort, LOCATIONS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.locations)
      .where(combineConditions(this.buildConditions(query)));
    const listQuery = orderBy ? base.orderBy(...orderBy) : base;
    // PERF-14: CSV 出力だけ件数を絞る(limit 指定が無い時は従来どおり全件)
    return await (limit === undefined ? listQuery : listQuery.limit(limit));
  }

  async findManyPage(
    query: GetLocationsQuery,
    params: PaginationParams,
    sort: SortQuery = {},
  ): Promise<LocationRecord[]> {
    const orderBy = buildOrderBy(sort, LOCATIONS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.locations)
      .where(combineConditions(this.buildConditions(query)));
    const q = orderBy ? base.orderBy(...orderBy) : base;
    return await q.limit(params.limit).offset(toOffset(params));
  }

  async countMany(query: GetLocationsQuery): Promise<number> {
    const result = await this.db
      .select({ value: count() })
      .from(schema.locations)
      .where(combineConditions(this.buildConditions(query)));
    return result[0]?.value || 0;
  }

  async findById(id: string): Promise<LocationRecord | null> {
    const result = await this.db
      .select()
      .from(schema.locations)
      .where(eq(schema.locations.id, id))
      .limit(1);
    return result[0] || null;
  }

  /** ロケーションIDの一括取得(一覧と同じ形。状態は問わない)。件数の上限は route で検査する */
  async findByIds(ids: string[]): Promise<LocationRecord[]> {
    if (ids.length === 0) return [];
    return await this.db
      .select()
      .from(schema.locations)
      .where(inJsonList(schema.locations.id, ids))
      .orderBy(schema.locations.id);
  }

  async insert(record: NewLocationRecord): Promise<void> {
    await this.db.insert(schema.locations).values(record);
  }

  async update(id: string, record: Partial<NewLocationRecord>): Promise<void> {
    await this.db
      .update(schema.locations)
      .set(record)
      .where(eq(schema.locations.id, id));
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(schema.locations).where(eq(schema.locations.id, id));
  }

  /** 承認機能が有効な間の CSV 取込の事前読み込み: 既存のロケーションの id → 状態(TSK-023。チャンクごとに読む) */
  async findStatusByIds(ids: string[]): Promise<Map<string, string | null>> {
    if (ids.length === 0) return new Map();
    const rows = await fetchInChunks(ids, (chunk) =>
      this.db
        .select({ id: schema.locations.id, status: schema.locations.status })
        .from(schema.locations)
        .where(inArray(schema.locations.id, chunk)),
    );
    return new Map(rows.map((r) => [r.id, r.status] as const));
  }

  async bulkUpsert(
    records: Array<{
      id: string;
      warehouseId: string;
      name: string;
      memo: string | null;
      // warehouses.repository.tsのupsertWarehouseFromCsvと同じ方針。
      // CSVにstatus列が無い/空の場合は呼び出し元(locations.service.ts)が"active"を補う
      status: string;
      opId: string;
      now: Date;
    }>,
  ): Promise<number> {
    // TSK-016: 1行ずつではなく、全行を1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const statements = [];
    for (const item of records) {
      statements.push(this.db
        .insert(schema.locations)
        .values({
          id: item.id,
          warehouseId: item.warehouseId,
          name: item.name,
          memo: item.memo,
          status: item.status,
          createdBy: item.opId,
          createdAt: item.now,
          updatedBy: item.opId,
          updatedAt: item.now,
        })
        .onConflictDoUpdate({
          target: schema.locations.id,
          set: {
            warehouseId: item.warehouseId,
            name: item.name,
            memo: item.memo,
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
