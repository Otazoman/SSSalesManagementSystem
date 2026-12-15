import { drizzle } from "drizzle-orm/d1";
import { eq, inArray, count, asc } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import type { AppContext } from "../../../platform/http/app-context";
import { LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";

/** 分類1件(分類の表の行) */
export interface ItemCategoryRow {
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  memo: string | null;
}

/** 1回の INSERT に入れる紐づけの件数(1行4つのバインド変数。D1 は1文100個まで) */
const ASSIGNMENT_INSERT_CHUNK = 20;

export class ItemCategoriesRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  async getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  /** 分類の一覧(並び順・コードの順)。紐づく品目の数を付ける */
  async listCategories(includeInactive: boolean, limit?: number): Promise<(ItemCategoryRow & { itemCount: number })[]> {
    const categories = schema.analysisItemCategories;
    const assignments = schema.analysisItemCategoryItems;
    const listQuery = this.db
      .select({
        code: categories.code,
        name: categories.name,
        sortOrder: categories.sortOrder,
        isActive: categories.isActive,
        memo: categories.memo,
        itemCount: count(assignments.itemId),
      })
      .from(categories)
      .leftJoin(assignments, eq(assignments.categoryCode, categories.code))
      .where(includeInactive ? undefined : eq(categories.isActive, true))
      .groupBy(categories.code)
      .orderBy(asc(categories.sortOrder), asc(categories.code));
    // PERF-14: CSV 出力だけ件数を絞る(limit 指定が無い時は従来どおり全件)
    const rows = await (limit === undefined ? listQuery : listQuery.limit(limit));
    return rows;
  }

  async findCategoryByCode(code: string): Promise<ItemCategoryRow | null> {
    const res = await this.db.select().from(schema.analysisItemCategories).where(eq(schema.analysisItemCategories.code, code)).limit(1);
    return res[0] ?? null;
  }

  /** CSV 取込の事前読み込み: 指定コードの分類を、コード → 行 で返す(80件ずつ読む) */
  async findCategoriesByCodes(codes: string[]): Promise<Map<string, ItemCategoryRow>> {
    const rows = await fetchInChunks(codes, (chunk) =>
      this.db.select().from(schema.analysisItemCategories).where(inArray(schema.analysisItemCategories.code, chunk)),
    );
    return new Map(rows.map((r) => [r.code, r] as const));
  }

  /** 指定の品目IDのうち、品目マスタに存在するものの集合(80件ずつ読む) */
  async findExistingItemIds(itemIds: string[]): Promise<Set<string>> {
    const rows = await fetchInChunks(itemIds, (chunk) =>
      this.db.select({ id: schema.items.id }).from(schema.items).where(inArray(schema.items.id, chunk)),
    );
    return new Set(rows.map((r) => r.id));
  }

  /** 分類に紐づく品目(品目名つき・品目コードの順) */
  async findItemsOfCategory(code: string): Promise<{ itemId: string; name: string }[]> {
    return await this.db
      .select({ itemId: schema.analysisItemCategoryItems.itemId, name: schema.items.name })
      .from(schema.analysisItemCategoryItems)
      .innerJoin(schema.items, eq(schema.items.id, schema.analysisItemCategoryItems.itemId))
      .where(eq(schema.analysisItemCategoryItems.categoryCode, code))
      .orderBy(asc(schema.analysisItemCategoryItems.itemId));
  }

  /** 分類の全件(CSV の出力用。分類の並び順 → コード → 品目コード) */
  async findAllAssignments(limit?: number): Promise<{ categoryCode: string; itemId: string }[]> {
    const listQuery = this.db
      .select({ categoryCode: schema.analysisItemCategoryItems.categoryCode, itemId: schema.analysisItemCategoryItems.itemId })
      .from(schema.analysisItemCategoryItems)
      .innerJoin(schema.analysisItemCategories, eq(schema.analysisItemCategories.code, schema.analysisItemCategoryItems.categoryCode))
      .orderBy(asc(schema.analysisItemCategories.sortOrder), asc(schema.analysisItemCategoryItems.categoryCode), asc(schema.analysisItemCategoryItems.itemId));
    // PERF-14: CSV 出力だけ件数を絞る(limit 指定が無い時は従来どおり全件)
    return await (limit === undefined ? listQuery : listQuery.limit(limit));
  }

  async insertCategory(row: ItemCategoryRow, opId: string, now: Date): Promise<void> {
    await this.db.insert(schema.analysisItemCategories).values({
      code: row.code,
      name: row.name,
      sortOrder: row.sortOrder,
      isActive: row.isActive,
      memo: row.memo,
      createdBy: opId,
      createdAt: now,
      updatedBy: opId,
      updatedAt: now,
    });
  }

  async updateCategory(code: string, row: Omit<ItemCategoryRow, "code">, opId: string, now: Date): Promise<void> {
    await this.db
      .update(schema.analysisItemCategories)
      .set({ name: row.name, sortOrder: row.sortOrder, isActive: row.isActive, memo: row.memo, updatedBy: opId, updatedAt: now })
      .where(eq(schema.analysisItemCategories.code, code));
  }

  /** 分類を消す(紐づけも同じ batch で消す。外部キーの cascade に頼らない) */
  async deleteCategory(code: string): Promise<void> {
    await this.db.batch([
      this.db.delete(schema.analysisItemCategoryItems).where(eq(schema.analysisItemCategoryItems.categoryCode, code)),
      this.db.delete(schema.analysisItemCategories).where(eq(schema.analysisItemCategories.code, code)),
    ]);
  }

  async deleteAssignments(code: string): Promise<void> {
    await this.db.delete(schema.analysisItemCategoryItems).where(eq(schema.analysisItemCategoryItems.categoryCode, code));
  }

  /** 紐づけを入れる(1文あたりの件数を抑えて分割する。呼び出し側は記録して1回の batch で書く) */
  async insertAssignments(code: string, itemIds: string[], opId: string, now: Date): Promise<void> {
    for (let i = 0; i < itemIds.length; i += ASSIGNMENT_INSERT_CHUNK) {
      const chunk = itemIds.slice(i, i + ASSIGNMENT_INSERT_CHUNK);
      await this.db.insert(schema.analysisItemCategoryItems).values(
        chunk.map((itemId) => ({ categoryCode: code, itemId, createdBy: opId, createdAt: now })),
      );
    }
  }
}
