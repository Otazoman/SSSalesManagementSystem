import { drizzle } from "drizzle-orm/d1";
import { selectServiceItemIds } from "./service-items";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { DIRECT_SHIPMENT_WAREHOUSE_TYPE } from "./direct-shipment-warehouse";
import * as schema from "../../db/schema";
import { roundQuantity, sumQuantities } from "../quantity/quantity";
import { inJsonList } from "../repository/in-json-list";

/**
 * Item7残課題2-5: 倉庫単位の受注在庫引当。
 *
 * stock-reservation.repository.ts(品目単位・全倉庫合算、レガシー)はこの機能のリリース前に
 * 承認済みだった受注専用として温存し、変更しない。新規の受注はこちら(倉庫単位)を使う。
 * データ移行は行わない(リリース後に新規作成・提出される受注のみ新方式)。
 *
 * warehouseStockReservations(品目×倉庫の高速カウンタ)が原子的な排他制御を担い、
 * salesOrderItemReservations(受注明細×倉庫の引当実績ledger)がどの受注のどの明細が
 * いくら引き当てたかのトレーサビリティを担う(stocks:stockTransactionsと同じ関係)。
 */
export class WarehouseStockReservationRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  // BUG-056・BUG-065: 品目マスタでサービス(isService)の品目id(在庫・出荷・入荷の対象外。platform/inventory/service-items.ts)
  async findServiceItemIds(itemIds: Array<string | null | undefined>): Promise<Set<string>> {
    return selectServiceItemIds(this.db, itemIds);
  }

  static fromDb(
    db: ReturnType<typeof drizzle<typeof schema>>,
  ): WarehouseStockReservationRepository {
    const repo = Object.create(
      WarehouseStockReservationRepository.prototype,
    ) as WarehouseStockReservationRepository;
    repo.db = db;
    return repo;
  }

  // 品目1件について、倉庫ごとの利用可能数量(在庫合計-引当済数量)を在庫が多い順に返す。
  // FIFO自動割当・#2の参照表示の両方から使う
  async getAvailableByWarehouse(
    itemId: string,
  ): Promise<Array<{ warehouseId: string; warehouseName: string; available: number }>> {
    const stockRows = await this.db
      .select({
        warehouseId: schema.stocks.warehouseId,
        warehouseName: schema.warehouses.name,
        total: sql<number>`SUM(${schema.stocks.quantity})`,
      })
      .from(schema.stocks)
      .innerJoin(schema.warehouses, eq(schema.warehouses.id, schema.stocks.warehouseId))
      .where(
        and(
          eq(schema.stocks.itemId, itemId),
          eq(schema.stocks.qualityStatus, "NORMAL"),
          // REQ-005: 直送用の倉庫(直送完了の記録用。在庫は常に0に戻る)からは引き当てない
          ne(schema.warehouses.warehouseType, DIRECT_SHIPMENT_WAREHOUSE_TYPE),
        ),
      )
      .groupBy(schema.stocks.warehouseId, schema.warehouses.name);

    const reservedRows = await this.db
      .select({
        warehouseId: schema.warehouseStockReservations.warehouseId,
        reservedQuantity: schema.warehouseStockReservations.reservedQuantity,
      })
      .from(schema.warehouseStockReservations)
      .where(eq(schema.warehouseStockReservations.itemId, itemId));
    const reservedByWarehouse = new Map(reservedRows.map((r) => [r.warehouseId, r.reservedQuantity]));

    return stockRows
      .map((row) => ({
        warehouseId: row.warehouseId,
        warehouseName: row.warehouseName,
        // TSK-015: 在庫の合計と引当の差は、小数3桁に丸める
        available: roundQuantity(Number(row.total || 0) - (reservedByWarehouse.get(row.warehouseId) || 0)),
      }))
      .sort((a, b) => b.available - a.available);
  }

  // BUG-161: 複数品目の倉庫ごとの利用可能数量をまとめて読む(getAvailableByWarehouseを品目ごとに呼ぶと
  // 2クエリ×品目数になるため、在庫と引当をそれぞれ1回ずつ読む)。条件・丸めは getAvailableByWarehouse と同じ。
  // 戻り値: 品目ID → (倉庫ID → 利用可能数量)。在庫行の無い品目・倉庫は含まれない
  async getAvailableByWarehouseForItems(itemIds: string[]): Promise<Map<string, Map<string, number>>> {
    const result = new Map<string, Map<string, number>>();
    if (itemIds.length === 0) return result;

    const stockRows = await this.db
      .select({
        itemId: schema.stocks.itemId,
        warehouseId: schema.stocks.warehouseId,
        total: sql<number>`SUM(${schema.stocks.quantity})`,
      })
      .from(schema.stocks)
      .innerJoin(schema.warehouses, eq(schema.warehouses.id, schema.stocks.warehouseId))
      .where(
        and(
          inJsonList(schema.stocks.itemId, itemIds),
          eq(schema.stocks.qualityStatus, "NORMAL"),
          // REQ-005: 直送用の倉庫からは引き当てない(getAvailableByWarehouseと同じ条件)
          ne(schema.warehouses.warehouseType, DIRECT_SHIPMENT_WAREHOUSE_TYPE),
        ),
      )
      .groupBy(schema.stocks.itemId, schema.stocks.warehouseId);

    const reservedRows = await this.db
      .select({
        itemId: schema.warehouseStockReservations.itemId,
        warehouseId: schema.warehouseStockReservations.warehouseId,
        reservedQuantity: schema.warehouseStockReservations.reservedQuantity,
      })
      .from(schema.warehouseStockReservations)
      .where(inJsonList(schema.warehouseStockReservations.itemId, itemIds));
    const reservedByItemWarehouse = new Map<string, number>();
    for (const r of reservedRows) {
      reservedByItemWarehouse.set(`${r.itemId}\u0000${r.warehouseId}`, r.reservedQuantity);
    }

    for (const row of stockRows) {
      const available = roundQuantity(
        Number(row.total || 0) - (reservedByItemWarehouse.get(`${row.itemId}\u0000${row.warehouseId}`) || 0),
      );
      const byWarehouse = result.get(row.itemId) ?? new Map<string, number>();
      byWarehouse.set(row.warehouseId, available);
      result.set(row.itemId, byWarehouse);
    }
    return result;
  }

  // 指定倉庫の在庫を quantity 分だけ引き当てる(原子的、stock-reservation.repository.tsの
  // tryReserve()と同じ「WHERE句に残量条件を入れた単一UPDATE文」パターンを倉庫単位に拡張)
  async tryReserve(
    itemId: string,
    warehouseId: string,
    requested: number,
    now: Date,
  ): Promise<boolean> {
    // TSK-015: 比べる値と足した結果を小数3桁に丸める(浮動小数の誤差で、足りる在庫を不足と判定しないため)
    const quantity = roundQuantity(requested);
    if (quantity <= 0) return true;

    await this.db
      .insert(schema.warehouseStockReservations)
      .values({ itemId, warehouseId, reservedQuantity: 0, updatedAt: now })
      .onConflictDoNothing();

    const result = await this.db
      .update(schema.warehouseStockReservations)
      .set({
        reservedQuantity: sql`ROUND(${schema.warehouseStockReservations.reservedQuantity} + ${quantity}, 3)`,
        updatedAt: now,
      })
      .where(
        sql`${schema.warehouseStockReservations.itemId} = ${itemId} AND ${schema.warehouseStockReservations.warehouseId} = ${warehouseId} AND ROUND(
          COALESCE(
            (SELECT SUM(${schema.stocks.quantity}) FROM ${schema.stocks}
              WHERE ${schema.stocks.itemId} = ${itemId} AND ${schema.stocks.warehouseId} = ${warehouseId}
                AND ${schema.stocks.qualityStatus} = 'NORMAL'),
            0
          ) - ${schema.warehouseStockReservations.reservedQuantity},
          3
        ) >= ${quantity}`,
      );

    return result.meta.changes > 0;
  }

  async release(itemId: string, warehouseId: string, requested: number, now: Date): Promise<void> {
    const quantity = roundQuantity(requested);
    if (quantity <= 0) return;

    await this.db
      .update(schema.warehouseStockReservations)
      .set({
        reservedQuantity: sql`MAX(ROUND(${schema.warehouseStockReservations.reservedQuantity} - ${quantity}, 3), 0)`,
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.warehouseStockReservations.itemId, itemId),
          eq(schema.warehouseStockReservations.warehouseId, warehouseId),
        ),
      );
  }

  async insertReservationLedgerRow(
    salesOrderItemId: string,
    warehouseId: string,
    quantity: number,
    now: Date,
  ): Promise<void> {
    await this.db.insert(schema.salesOrderItemReservations).values({
      id: crypto.randomUUID(),
      salesOrderItemId,
      warehouseId,
      reservedQuantity: roundQuantity(quantity),
      createdAt: now,
      updatedAt: now,
    });
  }

  // BUG-166: 受注全体の一括引当(reserveOrderItemsWarehouseAware)で batch に入れる文。
  // 行の作成と残量条件は tryReserve() と同じ。残量が足りない時は json('在庫不足') で SQL のエラーにし、
  // batch 全体を取り消す(他の処理が先に同じ在庫を引当てた時に、途中まで書いた引当が残らないように)
  batchReserveStatements(itemId: string, attempt: PlannedReservationAttempt, now: Date): BatchItem<"sqlite">[] {
    const { warehouseId, quantity } = attempt;
    const insert = this.db
      .insert(schema.warehouseStockReservations)
      .values({ itemId, warehouseId, reservedQuantity: 0, updatedAt: now })
      .onConflictDoNothing();
    // tryReserve() と同じく、引当できない時も行は作られる(この時は残量の更新をしない)
    if (!attempt.ok) return [insert];
    const update = this.db
      .update(schema.warehouseStockReservations)
      .set({
        reservedQuantity: sql`CASE WHEN ROUND(
            COALESCE(
              (SELECT SUM(${schema.stocks.quantity}) FROM ${schema.stocks}
                WHERE ${schema.stocks.itemId} = ${itemId} AND ${schema.stocks.warehouseId} = ${warehouseId}
                  AND ${schema.stocks.qualityStatus} = 'NORMAL'),
              0
            ) - ${schema.warehouseStockReservations.reservedQuantity},
            3
          ) >= ${quantity}
          THEN ROUND(${schema.warehouseStockReservations.reservedQuantity} + ${quantity}, 3)
          ELSE json('在庫不足') END`,
        updatedAt: now,
      })
      .where(
        sql`${schema.warehouseStockReservations.itemId} = ${itemId} AND ${schema.warehouseStockReservations.warehouseId} = ${warehouseId}`,
      );
    return [insert, update];
  }

  batchLedgerStatement(salesOrderItemId: string, warehouseId: string, quantity: number, now: Date): BatchItem<"sqlite"> {
    return this.db.insert(schema.salesOrderItemReservations).values({
      id: crypto.randomUUID(),
      salesOrderItemId,
      warehouseId,
      reservedQuantity: roundQuantity(quantity),
      createdAt: now,
      updatedAt: now,
    });
  }

  batchBackorderStatement(orderItemId: string, backorderedQuantity: number): BatchItem<"sqlite"> {
    return this.db
      .update(schema.salesOrderItems)
      .set({ backorderedQuantity })
      .where(eq(schema.salesOrderItems.id, orderItemId));
  }

  async setOrderItemBackorder(orderItemId: string, backorderedQuantity: number): Promise<void> {
    await this.batchBackorderStatement(orderItemId, backorderedQuantity);
  }

  async runBatch(statements: BatchItem<"sqlite">[]): Promise<void> {
    if (statements.length > 0) await this.db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }

  async findReservationsByOrderItemIds(
    orderItemIds: string[],
  ): Promise<Array<typeof schema.salesOrderItemReservations.$inferSelect>> {
    if (orderItemIds.length === 0) return [];
    return await this.db
      .select()
      .from(schema.salesOrderItemReservations)
      .where(inJsonList(schema.salesOrderItemReservations.salesOrderItemId, orderItemIds));
  }

  // Item7残課題6: 出庫実績確定により実際に出荷された分だけ、ledgerを古い順に消費する
  // (0になった行は削除)。カウンタ側の減算はrelease()を別途呼ぶ側の責務とする
  async consumeReservationLedger(
    salesOrderItemId: string,
    warehouseId: string,
    quantity: number,
    now: Date,
  ): Promise<void> {
    if (quantity <= 0) return;

    const rows = await this.db
      .select()
      .from(schema.salesOrderItemReservations)
      .where(
        and(
          eq(schema.salesOrderItemReservations.salesOrderItemId, salesOrderItemId),
          eq(schema.salesOrderItemReservations.warehouseId, warehouseId),
        ),
      )
      .orderBy(asc(schema.salesOrderItemReservations.createdAt));

    // BUG-048: 消費する行の削除・減算は1回の batch で書き込む(途中で失敗して一部の行だけ消費されないように)
    // TSK-015: 消費する数量と行の数量は小数3桁に丸めて比べ、引いた結果も丸める
    const statements: BatchItem<"sqlite">[] = [];
    let remaining = roundQuantity(quantity);
    for (const row of rows) {
      if (remaining <= 0) break;
      const rowQuantity = roundQuantity(row.reservedQuantity);
      if (rowQuantity <= remaining) {
        statements.push(
          this.db.delete(schema.salesOrderItemReservations).where(eq(schema.salesOrderItemReservations.id, row.id)),
        );
        remaining = roundQuantity(remaining - rowQuantity);
      } else {
        statements.push(
          this.db
            .update(schema.salesOrderItemReservations)
            .set({ reservedQuantity: roundQuantity(rowQuantity - remaining), updatedAt: now })
            .where(eq(schema.salesOrderItemReservations.id, row.id)),
        );
        remaining = 0;
      }
    }
    if (statements.length > 0) await this.db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }

  // BUG-166: 直送の出庫の確定で、受注明細の全件分の ledger を古い順にまとめて読む(受注明細ごとの並びは
  // 明細ごとに読んでいた時と同じ。createdAt の同じ行の並びは従来どおり DB の順)
  async findLedgerRowsOldestFirst(
    salesOrderItemIds: string[],
  ): Promise<Array<typeof schema.salesOrderItemReservations.$inferSelect>> {
    if (salesOrderItemIds.length === 0) return [];
    return await this.db
      .select()
      .from(schema.salesOrderItemReservations)
      .where(inJsonList(schema.salesOrderItemReservations.salesOrderItemId, salesOrderItemIds))
      .orderBy(asc(schema.salesOrderItemReservations.createdAt));
  }

  // BUG-166: release() と同じ更新文を、batch に入れるために返す
  releaseStatement(itemId: string, warehouseId: string, requested: number, now: Date): BatchItem<"sqlite"> | null {
    const quantity = roundQuantity(requested);
    if (quantity <= 0) return null;
    return this.db
      .update(schema.warehouseStockReservations)
      .set({
        reservedQuantity: sql`MAX(ROUND(${schema.warehouseStockReservations.reservedQuantity} - ${quantity}, 3), 0)`,
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.warehouseStockReservations.itemId, itemId),
          eq(schema.warehouseStockReservations.warehouseId, warehouseId),
        ),
      );
  }

  ledgerDeleteStatement(id: string): BatchItem<"sqlite"> {
    return this.db.delete(schema.salesOrderItemReservations).where(eq(schema.salesOrderItemReservations.id, id));
  }

  ledgerUpdateStatement(id: string, reservedQuantity: number, now: Date): BatchItem<"sqlite"> {
    return this.db
      .update(schema.salesOrderItemReservations)
      .set({ reservedQuantity, updatedAt: now })
      .where(eq(schema.salesOrderItemReservations.id, id));
  }

  // BUG-168: 受注が下書き(DRAFT)に戻る時(申請の開始失敗・差戻し・取下げ・一括差戻し)に使う。
  // 受注の明細が持つ引当の記録(ledger)を実績として、倉庫ごとの引当カウンタを減らし、ledgerを消し、
  // 明細のバックオーダーを0に戻す。カウンタ・ledger・バックオーダーは1回の batch で書き込む
  // (途中で失敗して一部だけ残らないように)。カウンタの減算は行ごとの MAX(ROUND(...,3),0) と同じ丸め方
  async releaseAndClearOrderReservations(
    items: Array<{ id: string; itemId: string | null }>,
    now: Date,
  ): Promise<void> {
    const orderItemIds = items.map((i) => i.id);
    if (orderItemIds.length === 0) return;
    const reservations = await this.findReservationsByOrderItemIds(orderItemIds);
    const itemIdByOrderItemId = new Map(items.map((i) => [i.id, i.itemId]));

    // 品目×倉庫ごとに数量を合算し、カウンタは1回だけ減らす
    const releaseByItemWarehouse = new Map<string, { itemId: string; warehouseId: string; quantity: number }>();
    for (const r of reservations) {
      const itemId = itemIdByOrderItemId.get(r.salesOrderItemId);
      if (!itemId) continue;
      const key = `${itemId}\u0000${r.warehouseId}`;
      const current = releaseByItemWarehouse.get(key) ?? { itemId, warehouseId: r.warehouseId, quantity: 0 };
      current.quantity = roundQuantity(current.quantity + r.reservedQuantity);
      releaseByItemWarehouse.set(key, current);
    }

    const statements: BatchItem<"sqlite">[] = [];
    for (const { itemId, warehouseId, quantity } of releaseByItemWarehouse.values()) {
      if (quantity <= 0) continue;
      statements.push(
        this.db
          .update(schema.warehouseStockReservations)
          .set({
            reservedQuantity: sql`MAX(ROUND(${schema.warehouseStockReservations.reservedQuantity} - ${quantity}, 3), 0)`,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.warehouseStockReservations.itemId, itemId),
              eq(schema.warehouseStockReservations.warehouseId, warehouseId),
            ),
          ),
      );
    }
    if (reservations.length > 0) {
      statements.push(
        this.db
          .delete(schema.salesOrderItemReservations)
          .where(inJsonList(schema.salesOrderItemReservations.salesOrderItemId, orderItemIds)),
      );
    }
    statements.push(
      this.db
        .update(schema.salesOrderItems)
        .set({ backorderedQuantity: 0 })
        .where(inJsonList(schema.salesOrderItems.id, orderItemIds)),
    );
    await this.db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }
}

export interface WarehouseAllocationRequestLine {
  warehouseId: string;
  quantity: number;
}

export interface WarehouseAwareOrderItem {
  id: string; // sales_order_items.id
  itemId: string | null;
  quantity: number;
  inputType?: string | null;
  // DBに保存されているJSON文字列(未指定はnull)。パース失敗時は自動FIFO割当にフォールバックする
  warehouseAllocationRequest?: string | null;
}

// id を読まない処理(引当の調整・不足のプレビュー)が受け取る明細の型。新しく追加した明細はまだ id が無いため
export type WarehouseAwareOrderItemWithoutId = Omit<WarehouseAwareOrderItem, "id">;

export interface WarehouseAwareReservationResult {
  reservations: WarehouseAllocationRequestLine[];
  backorderedQuantity: number;
}

function isReservableLine(
  item: WarehouseAwareOrderItemWithoutId,
): item is WarehouseAwareOrderItemWithoutId & { itemId: string } {
  return !!item.itemId && item.inputType === "MASTER";
}

function parseAllocationRequest(raw?: string | null): WarehouseAllocationRequestLine[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const lines = parsed.filter(
      (l): l is WarehouseAllocationRequestLine =>
        l && typeof l.warehouseId === "string" && typeof l.quantity === "number" && l.quantity > 0,
    );
    return lines.length > 0 ? lines : null;
  } catch {
    return null;
  }
}

// 受注明細1件を引き当てる。手動の倉庫内訳指定(warehouseAllocationRequest)があればその通りに、
// なければ在庫が多い倉庫順に自動でFIFO割当する(複数倉庫にまたがってもよい)。
// 不足分は失敗として扱わずbackorderedQuantityに積む(与信警告と同じ非ブロッキング方針)
async function reserveSingleItem(
  repo: WarehouseStockReservationRepository,
  itemId: string,
  quantity: number,
  allocationRequest: WarehouseAllocationRequestLine[] | null,
  now: Date,
): Promise<WarehouseAwareReservationResult> {
  const reservations: WarehouseAllocationRequestLine[] = [];
  // TSK-015: 残りの数量は、引くたびに小数3桁に丸める
  let remaining = roundQuantity(quantity);

  if (allocationRequest) {
    // 指定倉庫の実際の在庫を超える指定だった場合、確保できる分だけ引き当てて残りはバックオーダーにする
    // (全量が無ければ何も引き当てない、という挙動にはしない。非ブロッキング方針を優先する)
    const availableByWarehouse = new Map(
      (await repo.getAvailableByWarehouse(itemId)).map((c) => [c.warehouseId, c.available]),
    );
    for (const line of allocationRequest) {
      if (remaining <= 0) break;
      const availableHere = Math.max(availableByWarehouse.get(line.warehouseId) || 0, 0);
      const want = roundQuantity(Math.min(line.quantity, remaining, availableHere));
      if (want <= 0) continue;
      const ok = await repo.tryReserve(itemId, line.warehouseId, want, now);
      if (ok) {
        reservations.push({ warehouseId: line.warehouseId, quantity: want });
        remaining = roundQuantity(remaining - want);
      }
    }
    return { reservations, backorderedQuantity: Math.max(remaining, 0) };
  }

  const candidates = await repo.getAvailableByWarehouse(itemId);
  for (const candidate of candidates) {
    if (remaining <= 0) break;
    if (candidate.available <= 0) continue;
    const want = roundQuantity(Math.min(candidate.available, remaining));
    const ok = await repo.tryReserve(itemId, candidate.warehouseId, want, now);
    if (ok) {
      reservations.push({ warehouseId: candidate.warehouseId, quantity: want });
      remaining = roundQuantity(remaining - want);
    }
  }
  return { reservations, backorderedQuantity: Math.max(remaining, 0) };
}

// BUG-166: 一括の引当の計画の1回分(tryReserve に相当)。ok は、残量が足りて引当てられたか
interface PlannedReservationAttempt {
  warehouseId: string;
  quantity: number;
  ok: boolean;
}

// reserveSingleItem と同じ順番・同じ判定で、メモリ上の利用可能数量(available: 倉庫ID→数量)に対して引当を計画する。
// 引当できた分は available から引く(後の明細が、先の明細で引き当てた分を見られるように)
function planReserveSingleItem(
  available: Map<string, number>,
  quantity: number,
  allocationRequest: WarehouseAllocationRequestLine[] | null,
): { attempts: PlannedReservationAttempt[]; reservations: WarehouseAllocationRequestLine[]; backorderedQuantity: number } {
  const attempts: PlannedReservationAttempt[] = [];
  const reservations: WarehouseAllocationRequestLine[] = [];
  let remaining = roundQuantity(quantity);

  // tryReserve() と同じ条件(利用可能数量が引く数量以上)で計画し、足りれば in-memory の数量から引く
  const tryPlan = (warehouseId: string, want: number): boolean => {
    const current = available.get(warehouseId) ?? 0;
    const ok = roundQuantity(current) >= want;
    attempts.push({ warehouseId, quantity: want, ok });
    if (ok) available.set(warehouseId, roundQuantity(current - want));
    return ok;
  };

  if (allocationRequest) {
    // 従来は関数の最初に1回だけ読んでいた利用可能数量(同じ倉庫が複数行あっても、この時点の値で判定する)
    const snapshot = new Map(available);
    for (const line of allocationRequest) {
      if (remaining <= 0) break;
      const availableHere = Math.max(snapshot.get(line.warehouseId) || 0, 0);
      const want = roundQuantity(Math.min(line.quantity, remaining, availableHere));
      if (want <= 0) continue;
      if (tryPlan(line.warehouseId, want)) {
        reservations.push({ warehouseId: line.warehouseId, quantity: want });
        remaining = roundQuantity(remaining - want);
      }
    }
    return { attempts, reservations, backorderedQuantity: Math.max(remaining, 0) };
  }

  // getAvailableByWarehouse と同じ並び(利用可能数量の多い順。同じ数量は読んだ順のまま)
  const candidates = [...available]
    .map(([warehouseId, a]) => ({ warehouseId, available: a }))
    .sort((a, b) => b.available - a.available);
  for (const candidate of candidates) {
    if (remaining <= 0) break;
    if (candidate.available <= 0) continue;
    const want = roundQuantity(Math.min(candidate.available, remaining));
    if (tryPlan(candidate.warehouseId, want)) {
      reservations.push({ warehouseId: candidate.warehouseId, quantity: want });
      remaining = roundQuantity(remaining - want);
    }
  }
  return { attempts, reservations, backorderedQuantity: Math.max(remaining, 0) };
}

// 引当の対象の明細(品目あり・MASTER・サービス品目でない)と、手動の倉庫内訳の指定を集める
async function collectReservationTargets(
  repo: WarehouseStockReservationRepository,
  items: WarehouseAwareOrderItem[],
): Promise<Array<{ item: WarehouseAwareOrderItem & { itemId: string }; allocationRequest: WarehouseAllocationRequestLine[] | null }>> {
  const targets: Array<{ item: WarehouseAwareOrderItem & { itemId: string }; allocationRequest: WarehouseAllocationRequestLine[] | null }> = [];
  // BUG-056: サービス品目(isService)は在庫を持たないため対象外
  const serviceItemIds = await repo.findServiceItemIds(items.map((item) => item.itemId));
  for (const item of items) {
    if (!isReservableLine(item) || serviceItemIds.has(item.itemId)) continue;
    targets.push({ item, allocationRequest: parseAllocationRequest(item.warehouseAllocationRequest) });
  }
  return targets;
}

// 1明細ずつ読んで書く従来の処理(在庫の取り合いの時の引き直し・1明細ずつの結果との比較に使う)。
// 引当の後に、各明細のバックオーダーを書く
async function reserveTargetsOneByOne(
  repo: WarehouseStockReservationRepository,
  targets: Array<{ item: WarehouseAwareOrderItem & { itemId: string }; allocationRequest: WarehouseAllocationRequestLine[] | null }>,
  now: Date,
): Promise<Map<string, WarehouseAwareReservationResult>> {
  const results = new Map<string, WarehouseAwareReservationResult>();
  for (const { item, allocationRequest } of targets) {
    const result = await reserveSingleItem(repo, item.itemId, item.quantity, allocationRequest, now);
    for (const r of result.reservations) {
      await repo.insertReservationLedgerRow(item.id, r.warehouseId, r.quantity, now);
    }
    results.set(item.id, result);
  }
  for (const [orderItemId, result] of results) {
    await repo.setOrderItemBackorder(orderItemId, result.backorderedQuantity);
  }
  return results;
}

// BUG-166: 読んでから書くまでに、他の処理が同じ在庫を先に引当てた時に出る、在庫不足のSQLエラー
// (batchReserveStatements の json('在庫不足'))かどうか
// (stocks.service.ts の commitStockWrites と同じ判定。D1 のエラーは cause に入ることがあるため両方を見る)
function isInsufficientStockError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const cause = (err as { cause?: unknown }).cause;
  const message = `${err.message} ${cause instanceof Error ? cause.message : String(cause ?? "")}`;
  return /malformed JSON/i.test(message);
}

// BUG-166: 受注全体の引当を、読むのを1回・書くのを1回の batch にまとめる。品目ごとの利用可能数量を1回読み、
// 明細の順に reserveSingleItem と同じ判定をメモリ上で行い、引当・ledger・バックオーダーを1つの batch で書く。
// batch の途中で在庫不足が出た時(読んでから書くまでの取り合い)は、batch 全体が取り消されているので、
// 1明細ずつの従来の処理で引き直す
async function reserveTargetsInBatch(
  repo: WarehouseStockReservationRepository,
  targets: Array<{ item: WarehouseAwareOrderItem & { itemId: string }; allocationRequest: WarehouseAllocationRequestLine[] | null }>,
  now: Date,
): Promise<Map<string, WarehouseAwareReservationResult>> {
  const itemIds = [...new Set(targets.map(({ item }) => item.itemId))];
  const availabilityByItem = await repo.getAvailableByWarehouseForItems(itemIds);
  // 品目ごとの、倉庫ごとの利用可能数量(計画の途中で減らしていく)
  const availableByItem = new Map<string, Map<string, number>>();
  const results = new Map<string, WarehouseAwareReservationResult>();
  const statements: BatchItem<"sqlite">[] = [];
  for (const { item, allocationRequest } of targets) {
    let available = availableByItem.get(item.itemId);
    if (!available) {
      available = new Map(availabilityByItem.get(item.itemId) ?? []);
      availableByItem.set(item.itemId, available);
    }
    const plan = planReserveSingleItem(available, item.quantity, allocationRequest);
    for (const attempt of plan.attempts) {
      statements.push(...repo.batchReserveStatements(item.itemId, attempt, now));
    }
    for (const r of plan.reservations) {
      statements.push(repo.batchLedgerStatement(item.id, r.warehouseId, r.quantity, now));
    }
    results.set(item.id, { reservations: plan.reservations, backorderedQuantity: plan.backorderedQuantity });
  }
  for (const [orderItemId, result] of results) {
    statements.push(repo.batchBackorderStatement(orderItemId, result.backorderedQuantity));
  }
  await repo.runBatch(statements);
  return results;
}

// 受注全体を引き当てる。品目ごとの合算はせず明細行単位で処理する(倉庫内訳は行ごとに異なりうるため)。
// 途中で失敗しても他の明細のロールバックは行わない(不足=バックオーダーとして許容する設計のため、
// レガシーのreserveOrderItemsOrRollbackと異なり全体失敗という概念自体が無い)
// BUG-166: 読み・書きを明細数によらず一定回数にまとめる(reserveTargetsInBatch)。在庫の取り合いで失敗した時だけ、
// 1明細ずつの従来の処理(reserveTargetsOneByOne)で引き直す。結果・書く内容は従来の1明細ずつの処理と同じ
export async function reserveOrderItemsWarehouseAware(
  repo: WarehouseStockReservationRepository,
  items: WarehouseAwareOrderItem[],
  now: Date,
): Promise<Map<string, WarehouseAwareReservationResult>> {
  const targets = await collectReservationTargets(repo, items);
  if (targets.length === 0) return new Map();
  try {
    return await reserveTargetsInBatch(repo, targets, now);
  } catch (err) {
    if (!isInsufficientStockError(err)) throw err;
    return reserveTargetsOneByOne(repo, targets, now);
  }
}

// 1明細ずつの従来の処理そのもの(比較・検証用。通常の経路では使わない)
export async function reserveOrderItemsOneByOne(
  repo: WarehouseStockReservationRepository,
  items: WarehouseAwareOrderItem[],
  now: Date,
): Promise<Map<string, WarehouseAwareReservationResult>> {
  return reserveTargetsOneByOne(repo, await collectReservationTargets(repo, items), now);
}

// Item7残課題2-5: バックオーダー(引当できなかった残数量)の手動再引当。
// 入庫等で在庫が増えた後、在庫一覧/受注画面からの手動操作で呼ばれる。常に自動FIFO割当のみを行う
// (元の手動倉庫内訳指定は初回引当で使い切ったものとして扱い、再試行では再現しない)
export async function retryBackorderedItems(
  repo: WarehouseStockReservationRepository,
  items: Array<{ id: string; itemId: string | null; inputType?: string | null; backorderedQuantity: number }>,
  now: Date,
): Promise<Map<string, WarehouseAwareReservationResult>> {
  const results = new Map<string, WarehouseAwareReservationResult>();
  // BUG-056: サービス品目(isService)は在庫を持たないため対象外
  const serviceItemIds = await repo.findServiceItemIds(items.map((item) => item.itemId));
  for (const item of items) {
    if (item.backorderedQuantity <= 0) continue;
    if (!isReservableLine({ ...item, quantity: item.backorderedQuantity })) continue;
    if (serviceItemIds.has(item.itemId as string)) continue;
    const result = await reserveSingleItem(repo, item.itemId as string, item.backorderedQuantity, null, now);
    for (const r of result.reservations) {
      await repo.insertReservationLedgerRow(item.id, r.warehouseId, r.quantity, now);
    }
    results.set(item.id, result);
  }
  return results;
}

// 受注削除時、明細に対応する倉庫単位引当を一括解放する(ledgerの実績に基づく。
// レガシーのreleaseOrderItemsとは異なり、品目合算の見積もりではなく実際に引き当てた
// 倉庫ごとの実績をそのまま解放するため過不足が生じない)
export async function releaseOrderItemsWarehouseAware(
  repo: WarehouseStockReservationRepository,
  items: Array<{ id: string; itemId: string | null }>,
  now: Date,
): Promise<void> {
  const orderItemIds = items.map((i) => i.id);
  const reservations = await repo.findReservationsByOrderItemIds(orderItemIds);
  if (reservations.length === 0) return;

  const itemIdByOrderItemId = new Map(items.map((i) => [i.id, i.itemId]));
  for (const r of reservations) {
    const itemId = itemIdByOrderItemId.get(r.salesOrderItemId);
    if (!itemId) continue;
    await repo.release(itemId, r.warehouseId, r.reservedQuantity, now);
  }
}

// Item7残課題6: 出荷指示/出庫の実績が確定(在庫が実際に減算)したタイミングで、その分だけ
// 受注明細の在庫引当を解放する。出荷指示の発行時点(在庫は動かない)では呼ばない
export async function releaseReservationForShippedQuantity(
  repo: WarehouseStockReservationRepository,
  salesOrderItemId: string,
  itemId: string,
  warehouseId: string,
  quantity: number,
  now: Date,
): Promise<void> {
  if (quantity <= 0) return;
  await repo.consumeReservationLedger(salesOrderItemId, warehouseId, quantity, now);
  await repo.release(itemId, warehouseId, quantity, now);
}

// REQ-005: 直送(仕入先から得意先へ直接納品)で出荷した数量の分、受注明細の在庫の手当てを外す。
// 直送は欠品を補うために使うことが多いため、まず欠品数量から減らし、残りは自社倉庫の引当を外す
// (外した引当の在庫は、他の受注で使えるようになる)。戻り値は、新しい欠品数量(呼ぶ側が受注明細へ保存する)
// BUG-166: 直送の出庫の明細ごとに、上の処理を順番に行うのと同じ結果を、読むのを1回・書くのを1回の batch で行う。
// 同じ受注明細を複数の出庫行が指す時は、前の行の消費・欠品の変更を見てから次の行を計算する(メモリ上で同じ順に進める)。
// 戻り値は持たない(欠品数量の変更は batch に入れて書く)
export async function adjustReservationsForDirectShipment(
  repo: WarehouseStockReservationRepository,
  adjustments: Array<{ orderItem: { id: string; itemId: string; backorderedQuantity: number }; quantity: number }>,
  now: Date,
): Promise<void> {
  const orderItemIds = [...new Set(adjustments.map((a) => a.orderItem.id))];
  if (orderItemIds.length === 0) return;
  // 受注明細ごとの ledger(古い順。消費するたびにメモリ上で減らす)
  const ledgerByOrderItem = new Map<string, Array<{ id: string; warehouseId: string; quantity: number }>>();
  for (const row of await repo.findLedgerRowsOldestFirst(orderItemIds)) {
    const rows = ledgerByOrderItem.get(row.salesOrderItemId) ?? [];
    rows.push({ id: row.id, warehouseId: row.warehouseId, quantity: roundQuantity(row.reservedQuantity) });
    ledgerByOrderItem.set(row.salesOrderItemId, rows);
  }
  // 受注明細ごとの欠品数量(同じ明細の後の行は、前の行で変えた欠品数量から計算する)
  const backorderByOrderItem = new Map(adjustments.map((a) => [a.orderItem.id, a.orderItem.backorderedQuantity]));

  const statements: BatchItem<"sqlite">[] = [];
  for (const { orderItem, quantity } of adjustments) {
    if (quantity <= 0) continue;
    const backordered = backorderByOrderItem.get(orderItem.id) ?? 0;
    // TSK-015: 欠品数量・引当から外す数量は小数3桁に丸める
    const fromBackorder = roundQuantity(Math.min(Math.max(backordered, 0), quantity));
    const fromReservation = roundQuantity(quantity - fromBackorder);
    if (fromReservation > 0) {
      // 古い順に fromReservation 分だけ ledger を消費する(倉庫を問わない。consume と同じ判定)
      const rows = ledgerByOrderItem.get(orderItem.id) ?? [];
      const consumed: WarehouseAllocationRequestLine[] = [];
      let remaining = roundQuantity(fromReservation);
      for (const row of [...rows]) {
        if (remaining <= 0) break;
        const take = Math.min(row.quantity, remaining);
        if (take <= 0) continue;
        if (take === row.quantity) {
          statements.push(repo.ledgerDeleteStatement(row.id));
          rows.splice(rows.indexOf(row), 1);
        } else {
          row.quantity = roundQuantity(row.quantity - take);
          statements.push(repo.ledgerUpdateStatement(row.id, row.quantity, now));
        }
        consumed.push({ warehouseId: row.warehouseId, quantity: take });
        remaining = roundQuantity(remaining - take);
      }
      ledgerByOrderItem.set(orderItem.id, rows);
      // 消費した分だけ、倉庫ごとのカウンタを減らす
      for (const line of consumed) {
        const release = repo.releaseStatement(orderItem.itemId, line.warehouseId, line.quantity, now);
        if (release) statements.push(release);
      }
    }
    const nextBackordered = roundQuantity(backordered - fromBackorder);
    if (nextBackordered !== backordered) {
      statements.push(repo.batchBackorderStatement(orderItem.id, nextBackordered));
      backorderByOrderItem.set(orderItem.id, nextBackordered);
    }
  }
  await repo.runBatch(statements);
}

// Item7残課題2-5フォローアップ6(2026-08-27): 承認機能ON時、在庫は「早い者勝ち」で
// 他の受注に先に消費されうる資源のため、与信確認とは異なり承認確定時ではなく
// 申請提出時点で確保する必要がある(ユーザー確認済み)。
//
// UPDATE(承認済み受注への変更申請)は、承認されるまで実際のsales_order_items行を
// 書き換えない設計(スナップショットをJSONで退避するのみ)のため、申請時点ではまだ
// 「新しい数量の明細行」自体がDB上に存在しない。そのため、以下の3関数一式で
// 「行が無くてもカウンタだけは正しく確保しておき、確定時に確定済みの実績をledgerへ
// 書き込むだけにする(在庫チェックはもう一度行わない)」という2段階方式を取る:
//   1. adjustReservationForUpdateSubmission (申請提出時): 旧明細の引当をカウンタから解放し、
//      新明細に対して引当を試みる。ledgerへの書込みは行わない(新明細行がまだ無いため)。
//      戻り値(どの倉庫からいくら確保できたか)を呼び出し元がスナップショットと一緒に保存する。
//   2. applyPendingUpdateReservationOutcome (承認確定時): 新明細行が実際に作成された後、
//      保存しておいた確保実績をledgerへ書き込むだけ。カウンタには一切触れない
//      (既に申請提出時点で正しい状態になっているため、ここで在庫チェックをやり直すと二重処理になる)。
//   3. revertPendingUpdateReservationOutcome (差戻し・取消時): 申請提出時に確保した新明細分を
//      解放し、旧明細のledger(申請中も一切書き換えていないため実績がそのまま残っている)を
//      元に同じ数量を再確保して、申請前の状態へ復元する。

export interface PendingUpdateReservationOutcomeItem {
  // 新明細配列(snapshot.items)内でのindex。承認確定時に実際に作成された明細行と
  // 同じ並び順で対応付けるためのキー(まだ実IDが無い時点の識別子として使う)
  index: number;
  itemId: string;
  reservations: WarehouseAllocationRequestLine[];
  backorderedQuantity: number;
}

export interface PendingUpdateReservationOutcome {
  items: PendingUpdateReservationOutcomeItem[];
}

export async function adjustReservationForUpdateSubmission(
  repo: WarehouseStockReservationRepository,
  oldItems: Array<{ id: string; itemId: string | null }>,
  newItems: WarehouseAwareOrderItemWithoutId[],
  now: Date,
): Promise<PendingUpdateReservationOutcome> {
  // 1. 旧明細の引当をカウンタから解放する(ledger行自体はここでは消さない。差戻し時の
  // 復元元として必要なため、実明細行が削除される承認確定時まで残しておく)
  await releaseOrderItemsWarehouseAware(repo, oldItems, now);

  // 2. 新明細に対して引当を試みる(ledgerへの書込みは行わない、対象の実明細行がまだ無いため)
  const outcomeItems: PendingUpdateReservationOutcomeItem[] = [];
  // BUG-056: サービス品目(isService)は在庫を持たないため対象外
  const serviceItemIds = await repo.findServiceItemIds(newItems.map((item) => item.itemId));
  for (let index = 0; index < newItems.length; index++) {
    const item = newItems[index];
    if (!isReservableLine(item) || serviceItemIds.has(item.itemId)) continue;
    const allocationRequest = parseAllocationRequest(item.warehouseAllocationRequest);
    const result = await reserveSingleItem(repo, item.itemId, item.quantity, allocationRequest, now);
    outcomeItems.push({
      index,
      itemId: item.itemId,
      reservations: result.reservations,
      backorderedQuantity: result.backorderedQuantity,
    });
  }
  return { items: outcomeItems };
}

export async function applyPendingUpdateReservationOutcome(
  repo: WarehouseStockReservationRepository,
  outcome: PendingUpdateReservationOutcome,
  newOrderItems: Array<{ id: string }>,
  now: Date,
): Promise<void> {
  for (const outcomeItem of outcome.items) {
    const orderItem = newOrderItems[outcomeItem.index];
    if (!orderItem) continue;
    for (const r of outcomeItem.reservations) {
      await repo.insertReservationLedgerRow(orderItem.id, r.warehouseId, r.quantity, now);
    }
  }
}

export async function revertPendingUpdateReservationOutcome(
  repo: WarehouseStockReservationRepository,
  outcome: PendingUpdateReservationOutcome,
  oldItems: Array<{ id: string; itemId: string | null }>,
  now: Date,
): Promise<void> {
  // 1. 申請提出時に新明細分として確保していたものを解放する
  for (const outcomeItem of outcome.items) {
    for (const r of outcomeItem.reservations) {
      await repo.release(outcomeItem.itemId, r.warehouseId, r.quantity, now);
    }
  }

  // 2. 旧明細のledger実績(申請中も書き換えていないためそのまま残っている)を元に、
  // 同じ数量を再確保して申請前の状態へ復元する。ベストエフォート(差戻し・取消は
  // 非committing操作のため、直前に他の処理が同じ在庫を先に確保していても致命的エラーにはしない)
  const oldItemIds = oldItems.map((i) => i.id);
  const oldReservations = await repo.findReservationsByOrderItemIds(oldItemIds);
  const itemIdByOrderItemId = new Map(oldItems.map((i) => [i.id, i.itemId]));
  for (const r of oldReservations) {
    const itemId = itemIdByOrderItemId.get(r.salesOrderItemId);
    if (!itemId) continue;
    await repo.tryReserve(itemId, r.warehouseId, r.reservedQuantity, now);
  }
}

export interface StockShortagePreviewItem {
  itemId: string;
  requestedQuantity: number;
  // 全倉庫合算の利用可能数量。ここが不足していれば、倉庫をどう組み合わせても引当不可能
  totalAvailable: number;
  // 倉庫内訳を手動指定している場合のみ、その倉庫単体で不足している行を積む
  // (全体では足りていても、指定した特定倉庫では足りないケースを個別に警告するため)
  warehouseShortfalls: Array<{ warehouseId: string; requested: number; available: number }>;
}

// Item7残課題2-5: 与信警告と同じ非破壊のプレビュー用チェック。実際の引当(warehouse_stock_reservations
// への書込み)は行わない。承認フラグのON/OFFに関わらず、保存・承認申請の各時点で「まず全体で
// 足りるか」→「倉庫内訳を指定している場合はその倉庫単体でも足りるか」の2段階でチェックする
export async function previewStockShortage(
  repo: WarehouseStockReservationRepository,
  items: WarehouseAwareOrderItemWithoutId[],
): Promise<StockShortagePreviewItem[]> {
  // 同一受注内に同じ商品が複数明細ある場合に対応するため、品目単位で数量・倉庫内訳を合算する
  const byItem = new Map<
    string,
    { quantity: number; allocationRequest: WarehouseAllocationRequestLine[] }
  >();
  // BUG-056: サービス品目(isService)は在庫を持たないため対象外
  const serviceItemIds = await repo.findServiceItemIds(items.map((item) => item.itemId));
  for (const item of items) {
    if (!isReservableLine(item) || serviceItemIds.has(item.itemId)) continue;
    const existing = byItem.get(item.itemId) || { quantity: 0, allocationRequest: [] };
    existing.quantity = roundQuantity(existing.quantity + item.quantity);
    const req = parseAllocationRequest(item.warehouseAllocationRequest);
    if (req) existing.allocationRequest.push(...req);
    byItem.set(item.itemId, existing);
  }

  // BUG-166: 品目ごとに倉庫の利用可能数量を読むと2クエリ×品目数になるため、対象の品目の分をまとめて読む
  const availabilityByItem = await repo.getAvailableByWarehouseForItems([...byItem.keys()]);
  const shortages: StockShortagePreviewItem[] = [];
  for (const [itemId, { quantity, allocationRequest }] of byItem) {
    // getAvailableByWarehouse と同じ並び(利用可能数量の多い順)にする
    const availability = [...(availabilityByItem.get(itemId) ?? new Map<string, number>())]
      .map(([warehouseId, available]) => ({ warehouseId, available }))
      .sort((a, b) => b.available - a.available);
    // 1段階目: まず全体(全倉庫合算)で足りるか
    const totalAvailable = sumQuantities(availability.map((a) => Math.max(a.available, 0)));

    // 2段階目: 倉庫内訳を指定している場合、その倉庫単体でも足りるか
    const warehouseShortfalls: StockShortagePreviewItem["warehouseShortfalls"] = [];
    if (allocationRequest.length > 0) {
      const availByWarehouse = new Map(availability.map((a) => [a.warehouseId, a.available]));
      for (const line of allocationRequest) {
        const available = Math.max(availByWarehouse.get(line.warehouseId) || 0, 0);
        if (available < line.quantity) {
          warehouseShortfalls.push({ warehouseId: line.warehouseId, requested: line.quantity, available });
        }
      }
    }

    if (totalAvailable < quantity || warehouseShortfalls.length > 0) {
      shortages.push({ itemId, requestedQuantity: quantity, totalAvailable, warehouseShortfalls });
    }
  }
  return shortages;
}
