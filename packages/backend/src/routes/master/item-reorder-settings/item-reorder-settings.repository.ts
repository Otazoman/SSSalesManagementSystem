import { drizzle } from "drizzle-orm/d1";
import { eq, and, count, inArray } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { ItemReorderSettingPayload } from "./item-reorder-settings.schema";
import { buildOrderBy, SortQuery } from "../../../platform/http/sort";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import {
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";
import type { AppContext } from "../../../platform/http/app-context";
import { LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";

// ヘッダクリックソート(追加要望D)の許可カラム
const ITEM_REORDER_SETTINGS_SORT_COLUMNS = {
  itemId: schema.itemReorderSettings.itemId,
  itemName: schema.items.name,
  warehouseId: schema.itemReorderSettings.warehouseId,
  warehouseName: schema.warehouses.name,
  reorderPoint: schema.itemReorderSettings.reorderPoint,
  safetyStock: schema.itemReorderSettings.safetyStock,
  memo: schema.itemReorderSettings.memo,
};

export class ItemReorderSettingsRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  // BUG-098: 承認のアダプター(workflow-engine)から、取得済みの drizzle を使って作る(他のマスタの repository と同じ)
  static fromDb(db: ReturnType<typeof drizzle<typeof schema>>): ItemReorderSettingsRepository {
    const repo: ItemReorderSettingsRepository = Object.create(ItemReorderSettingsRepository.prototype);
    repo.db = db;
    return repo;
  }

  async getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  // 一覧: 品目名・倉庫名・品目マスタの既定単位/税区分(検出ロジック用)を付与して返す
  async findAll(sort: SortQuery = {}, limit?: number) {
    const orderBy = buildOrderBy(sort, ITEM_REORDER_SETTINGS_SORT_COLUMNS);
    const base = this.db
      .select({
        id: schema.itemReorderSettings.id,
        itemId: schema.itemReorderSettings.itemId,
        itemName: schema.items.name,
        baseUnitCode: schema.items.baseUnitCode,
        taxCategoryCode: schema.items.taxCategoryCode,
        warehouseId: schema.itemReorderSettings.warehouseId,
        warehouseName: schema.warehouses.name,
        reorderPoint: schema.itemReorderSettings.reorderPoint,
        safetyStock: schema.itemReorderSettings.safetyStock,
        memo: schema.itemReorderSettings.memo,
        // BUG-098
        status: schema.itemReorderSettings.status,
      })
      .from(schema.itemReorderSettings)
      .innerJoin(schema.items, eq(schema.items.id, schema.itemReorderSettings.itemId))
      .innerJoin(
        schema.warehouses,
        eq(schema.warehouses.id, schema.itemReorderSettings.warehouseId),
      );
    const listQuery = orderBy ? base.orderBy(...orderBy) : base;
    // PERF-14: CSV 出力だけ件数を絞る(limit 指定が無い時は従来どおり全件)
    return await (limit === undefined ? listQuery : listQuery.limit(limit));
  }

  async findById(id: string) {
    const res = await this.db
      .select()
      .from(schema.itemReorderSettings)
      .where(eq(schema.itemReorderSettings.id, id))
      .limit(1);
    return res[0] || null;
  }

  // TSK-016: CSV の取込で、品目の設定をまとめて読む(findByItemAndWarehouse の代わりに、読んだ中から探す。IN 句は80件ずつ)
  async findByItemIds(itemIds: string[]) {
    return fetchInChunks(itemIds, (chunk) =>
      this.db.select().from(schema.itemReorderSettings).where(inArray(schema.itemReorderSettings.itemId, chunk)),
    );
  }

  // TSK-023: CSV 取込(承認 ON)の事前確認。承認申請中(PENDING)の設定の id を返す
  async findPendingApprovalIds(ids: string[]): Promise<Set<string>> {
    return await findPendingApprovalTargetIds(this.db, "master_item_reorder_settings", ids);
  }

  // TSK-023: 承認の履歴(承認済み・変更/停止/削除の申請)がある設定 の id を返す
  async findApprovalHistoryIds(ids: string[]): Promise<Set<string>> {
    return await findApprovalHistoryBlockedTargetIds(this.db, "master_item_reorder_settings", ids);
  }

  async findByItemAndWarehouse(itemId: string, warehouseId: string) {
    const res = await this.db
      .select()
      .from(schema.itemReorderSettings)
      .where(
        and(
          eq(schema.itemReorderSettings.itemId, itemId),
          eq(schema.itemReorderSettings.warehouseId, warehouseId),
        ),
      )
      .limit(1);
    return res[0] || null;
  }

  async insert(
    id: string,
    input: ItemReorderSettingPayload,
    opId: string,
    now: Date,
    // BUG-098: 新規登録の状態(承認 ON なら temporary)。省略時は active(今まで通り)
    status: "active" | "temporary" = "active",
  ) {
    await this.db.insert(schema.itemReorderSettings).values({
      id,
      itemId: input.itemId,
      warehouseId: input.warehouseId,
      reorderPoint: input.reorderPoint,
      safetyStock: input.safetyStock,
      memo: input.memo || null,
      status,
      createdBy: opId,
      createdAt: now,
      updatedBy: opId,
      updatedAt: now,
    });
  }

  async update(id: string, input: ItemReorderSettingPayload, opId: string, now: Date) {
    await this.db
      .update(schema.itemReorderSettings)
      .set({
        itemId: input.itemId,
        warehouseId: input.warehouseId,
        reorderPoint: input.reorderPoint,
        safetyStock: input.safetyStock,
        memo: input.memo || null,
        ...(input.status ? { status: input.status } : {}),
        updatedBy: opId,
        updatedAt: now,
      })
      .where(eq(schema.itemReorderSettings.id, id));
  }

  // BUG-098: 承認で状態だけ変える
  async updateStatus(id: string, status: string, opId: string, now: Date) {
    await this.db
      .update(schema.itemReorderSettings)
      .set({ status, updatedBy: opId, updatedAt: now })
      .where(eq(schema.itemReorderSettings.id, id));
  }

  // BUG-098: 承認のプレビュー用(品目名・倉庫名つき)
  async findWithNamesById(id: string) {
    const res = await this.db
      .select({
        setting: schema.itemReorderSettings,
        itemName: schema.items.name,
        warehouseName: schema.warehouses.name,
      })
      .from(schema.itemReorderSettings)
      .leftJoin(schema.items, eq(schema.items.id, schema.itemReorderSettings.itemId))
      .leftJoin(schema.warehouses, eq(schema.warehouses.id, schema.itemReorderSettings.warehouseId))
      .where(eq(schema.itemReorderSettings.id, id))
      .limit(1);
    return res[0] || null;
  }

  async delete(id: string) {
    const result = await this.db
      .delete(schema.itemReorderSettings)
      .where(eq(schema.itemReorderSettings.id, id));
    return result.meta.changes;
  }

  async count(): Promise<number> {
    const result = await this.db.select({ value: count() }).from(schema.itemReorderSettings);
    return result[0]?.value || 0;
  }
}
