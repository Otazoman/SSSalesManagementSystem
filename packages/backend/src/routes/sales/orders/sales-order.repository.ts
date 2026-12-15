import { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { selectServiceItemIds } from "../../../platform/inventory/service-items";
import { sql, eq, and, asc, desc, inArray, ne, gt, sum, or } from "drizzle-orm";
import { count as sqlCount } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { BatchItem } from "drizzle-orm/batch";
import { findActiveContactsByPartnerId, findMailTemplate, findPartnerById, findTaxCategoryRates, findUnitNames, findUserByEmployeeNumber } from "../../../platform/repository/common-queries";
import { SearchOrdersQuery } from "./sales-order.schema";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { combineConditions } from "../../../platform/repository/search-conditions";
import { PaginationParams, toOffset } from "../../../platform/http/pagination";
import { buildOrderBy, SortQuery } from "../../../platform/http/sort";
import { containsText } from "../../../platform/repository/text-search";
import { BadRequestError } from "../../../platform/http/http-error";
import { buildSalesOrderItemInsertRow, SalesOrderItemInput } from "./sales-order-item-mapper";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import { inJsonList } from "../../../platform/repository/in-json-list";
import { LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";
import type { AppContext } from "../../../platform/http/app-context";

type SalesOrderItemRow = ReturnType<typeof buildSalesOrderItemInsertRow> & { backorderedQuantity?: number };

// ヘッダクリックソート(追加要望D)の許可カラム
const SALES_ORDERS_SORT_COLUMNS = {
  id: schema.salesOrders.id,
  title: schema.salesOrders.title,
  partnerId: schema.salesOrders.partnerId,
  status: schema.salesOrders.status,
  orderDate: schema.salesOrders.orderDate,
  totalAmount: schema.salesOrders.totalAmount,
  createdAt: schema.salesOrders.createdAt,
  salesPersonEmployeeNumber: schema.salesOrders.salesPersonEmployeeNumber,
  inputPersonEmployeeNumber: schema.salesOrders.inputPersonEmployeeNumber,
  sourceQuoteId: schema.salesOrders.sourceQuoteId,
};

export class SalesOrderRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  // BUG-056・BUG-065: 品目マスタでサービス(isService)の品目id(在庫・出荷・入荷の対象外。platform/inventory/service-items.ts)
  async findServiceItemIds(itemIds: Array<string | null | undefined>): Promise<Set<string>> {
    return selectServiceItemIds(this.db, itemIds);
  }

  /**
   * 既にDrizzle化済みのdbインスタンスから構築する(workflow-engine/target-adapters等、
   * raw D1Databaseではなくワークフロー共通の既存db(AppDb)しか持たない文脈向け)。
   */
  static fromDb(db: ReturnType<typeof drizzle<typeof schema>>): SalesOrderRepository {
    const repo: SalesOrderRepository = Object.create(SalesOrderRepository.prototype);
    repo.db = db;
    return repo;
  }

  async getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  private buildOrderConditions(params: SearchOrdersQuery) {
    const conditions = [];
    if (params.id) conditions.push(containsText(schema.salesOrders.id, params.id));
    // BUG-162: 番号(id)または件名(title)の部分一致(一覧から伝票を選ぶ画面用。他の条件とは AND)
    if (params.keyword)
      conditions.push(
        or(containsText(schema.salesOrders.id, params.keyword), containsText(schema.salesOrders.title, params.keyword)),
      );
    if (params.title)
      conditions.push(containsText(schema.salesOrders.title, params.title));
    if (params.partnerId)
      conditions.push(eq(schema.salesOrders.partnerId, params.partnerId));
    if (params.status && params.status !== "all")
      conditions.push(eq(schema.salesOrders.status, params.status));
    if (params.sourceQuoteId)
      conditions.push(eq(schema.salesOrders.sourceQuoteId, params.sourceQuoteId));
    // REQ-030 手順7: 前受の絞り込み
    if (params.advanceStatus) {
      conditions.push(eq(schema.salesOrders.transactionType, "ADVANCE"));
      if (params.advanceStatus === "UNSETTLED") conditions.push(eq(schema.salesOrders.isPrepaid, false));
      if (params.advanceStatus === "SETTLED") conditions.push(eq(schema.salesOrders.isPrepaid, true));
    }

    if (params.startDate) {
      const startTimestamp = Math.floor(
        new Date(`${params.startDate}T00:00:00+09:00`).getTime() / 1000,
      );
      conditions.push(sql`${schema.salesOrders.createdAt} >= ${startTimestamp}`);
    }
    if (params.endDate) {
      const end = new Date(`${params.endDate}T00:00:00+09:00`);
      end.setDate(end.getDate() + 1);
      const endTimestamp = Math.floor(end.getTime() / 1000);
      conditions.push(sql`${schema.salesOrders.createdAt} < ${endTimestamp}`);
    }

    if (params.salesPerson) {
      conditions.push(
        eq(schema.salesOrders.salesPersonEmployeeNumber, params.salesPerson),
      );
    }

    if (params.itemName) {
      const matchingOrders = this.db
        .select({ salesOrderId: schema.salesOrderItems.salesOrderId })
        .from(schema.salesOrderItems)
        .where(containsText(schema.salesOrderItems.itemName, params.itemName));
      conditions.push(inArray(schema.salesOrders.id, matchingOrders));
    }

    // Item7残課題2-5: バックオーダー(引当不足)がある受注のみで絞り込む検索フィルタ
    if (params.hasBackorder === "true") {
      const backorderedOrders = this.db
        .select({ salesOrderId: schema.salesOrderItems.salesOrderId })
        .from(schema.salesOrderItems)
        .where(gt(schema.salesOrderItems.backorderedQuantity, 0));
      conditions.push(inArray(schema.salesOrders.id, backorderedOrders));
    }

    // 追加要望: 注残(受注数量に対して承認済みの売上計上がまだ満たない明細)がある受注のみで
    // 絞り込む検索フィルタ。sales-invoice-crud.service.tsのgetInvoicedQuantitiesByOrderItemIds
    // と同じ「承認済み(APPROVED)の売上計上のみを消込対象とし、RETURNは符号反転して差し引く」
    // 計算式を、一覧検索用にEXISTS相関サブクエリとしてそのまま踏襲する
    if (params.hasUnrecognizedSales === "true") {
      conditions.push(
        sql`EXISTS (
          SELECT 1 FROM ${schema.salesOrderItems}
          WHERE ${schema.salesOrderItems.salesOrderId} = ${schema.salesOrders.id}
            AND ${schema.salesOrderItems.quantity} > (
              SELECT COALESCE(SUM(
                CASE WHEN ${schema.salesInvoices.documentType} = 'RETURN'
                  THEN -${schema.salesInvoiceItems.quantity}
                  ELSE ${schema.salesInvoiceItems.quantity}
                END
              ), 0)
              FROM ${schema.salesInvoiceItems}
              INNER JOIN ${schema.salesInvoices}
                ON ${schema.salesInvoices.id} = ${schema.salesInvoiceItems.salesInvoiceId}
              WHERE ${schema.salesInvoiceItems.sourceOrderItemId} = ${schema.salesOrderItems.id}
                AND ${schema.salesInvoices.status} = 'APPROVED'
            )
        )`,
      );
    }

    return conditions;
  }

  async findOrders(params: SearchOrdersQuery, sort: SortQuery = {}) {
    const orderBy = buildOrderBy(sort, SALES_ORDERS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.salesOrders)
      .where(combineConditions(this.buildOrderConditions(params)));
    return await (orderBy ? base.orderBy(...orderBy) : base);
  }

  async findOrdersPage(
    params: SearchOrdersQuery,
    pagination: PaginationParams,
    sort: SortQuery = {},
  ) {
    const orderBy = buildOrderBy(sort, SALES_ORDERS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.salesOrders)
      .where(combineConditions(this.buildOrderConditions(params)));
    const q = orderBy ? base.orderBy(...orderBy) : base;
    return await q.limit(pagination.limit).offset(toOffset(pagination));
  }

  async countOrders(params: SearchOrdersQuery): Promise<number> {
    const result = await this.db
      .select({ value: sqlCount() })
      .from(schema.salesOrders)
      .where(combineConditions(this.buildOrderConditions(params)));
    return result[0]?.value || 0;
  }

  async findAttachmentsByOrderIds(orderIds: string[]) {
    if (orderIds.length === 0) return [];
    return await this.db
      .select()
      .from(schema.salesOrderAttachments)
      .where(inJsonList(schema.salesOrderAttachments.salesOrderId, orderIds));
  }

  async findOrderById(id: string) {
    const res = await this.db
      .select()
      .from(schema.salesOrders)
      .where(eq(schema.salesOrders.id, id))
      .limit(1);
    return res[0] || null;
  }

  async findOrderItems(salesOrderId: string) {
    return await this.db
      .select()
      .from(schema.salesOrderItems)
      .where(eq(schema.salesOrderItems.salesOrderId, salesOrderId))
      .orderBy(asc(schema.salesOrderItems.sortOrder));
  }

  // BUG-109: 直送の発注(isDirectShipment)の明細とつながる受注明細の id。直送は発注の「直送完了」で出荷するため、
  // 出荷指示・出庫の対象にしない
  async findDirectShipmentOrderItemIds(salesOrderItemIds: string[]): Promise<Set<string>> {
    if (salesOrderItemIds.length === 0) return new Set();
    const rows = await this.db
      .selectDistinct({ salesOrderItemId: schema.orderItems.salesOrderItemId })
      .from(schema.orderItems)
      .innerJoin(schema.orders, eq(schema.orders.id, schema.orderItems.orderId))
      .where(
        and(
          inJsonList(schema.orderItems.salesOrderItemId, salesOrderItemIds),
          eq(schema.orders.isDirectShipment, true),
        ),
      );
    return new Set(rows.map((r) => r.salesOrderItemId).filter((id): id is string => !!id));
  }

  async findOrderItemById(id: string) {
    const res = await this.db
      .select()
      .from(schema.salesOrderItems)
      .where(eq(schema.salesOrderItems.id, id))
      .limit(1);
    return res[0] || null;
  }

  // BUG-166: 直送完了の検証で明細ごとに読まないよう、受注明細を ID でまとめて読む(findOrderItemById と同じ列)
  async findOrderItemsByIds(ids: string[]) {
    if (ids.length === 0) return [];
    return await this.db
      .select()
      .from(schema.salesOrderItems)
      .where(inJsonList(schema.salesOrderItems.id, ids));
  }

  // Item9 Phase6: 欠品自動提案①(受注紐付け方式)。承認済み受注を横断して欠品(引当不足)明細を
  // フラットに一覧する。buildOrderConditions()のhasBackorderと同じgt(backorderedQuantity, 0)条件を
  // JOINして使う(受注単位の絞り込みではなく明細単位でそのままフラット化する点のみ異なる)
  async findBackorderedItemsAcrossOrders() {
    return await this.db
      .select({
        salesOrderId: schema.salesOrderItems.salesOrderId,
        salesOrderTitle: schema.salesOrders.title,
        id: schema.salesOrderItems.id,
        itemId: schema.salesOrderItems.itemId,
        itemName: schema.salesOrderItems.itemName,
        inputType: schema.salesOrderItems.inputType,
        quantity: schema.salesOrderItems.quantity,
        backorderedQuantity: schema.salesOrderItems.backorderedQuantity,
        unitPrice: schema.salesOrderItems.unitPrice,
        unitCode: schema.salesOrderItems.unitCode,
        taxCategoryCode: schema.salesOrderItems.taxCategoryCode,
        memo: schema.salesOrderItems.memo,
        // 新規要望(2026-10-18): 欠品から発注を作成する際の希望納期の初期値に使う
        deliveryDate: schema.salesOrderItems.deliveryDate,
      })
      .from(schema.salesOrderItems)
      .innerJoin(schema.salesOrders, eq(schema.salesOrders.id, schema.salesOrderItems.salesOrderId))
      .where(
        and(
          gt(schema.salesOrderItems.backorderedQuantity, 0),
          eq(schema.salesOrders.status, "APPROVED"),
        ),
      )
      .orderBy(asc(schema.salesOrders.id));
  }

  // Item7残課題6: 明細ごとの出荷済数量(item_shipment_itemsをitem_shipment_headersとJOINし、
  // 実際に確定(APPROVED)した出庫実績のみ集計する。出荷指示の指示数量は含まない)
  async getShippedQuantitiesByOrderItemIds(
    orderItemIds: string[],
  ): Promise<Array<{ salesOrderItemId: string | null; shippedQuantity: number }>> {
    if (orderItemIds.length === 0) return [];
    const rows = await this.db
      .select({
        salesOrderItemId: schema.itemShipmentItems.salesOrderItemId,
        shippedQuantity: sum(schema.itemShipmentItems.shippedQuantity),
      })
      .from(schema.itemShipmentItems)
      .innerJoin(
        schema.itemShipmentHeaders,
        eq(schema.itemShipmentHeaders.id, schema.itemShipmentItems.shipmentHeaderId),
      )
      .where(
        and(
          inJsonList(schema.itemShipmentItems.salesOrderItemId, orderItemIds),
          eq(schema.itemShipmentHeaders.status, "APPROVED"),
        ),
      )
      .groupBy(schema.itemShipmentItems.salesOrderItemId);
    return rows.map((r) => ({ salesOrderItemId: r.salesOrderItemId, shippedQuantity: roundQuantity(r.shippedQuantity) }));
  }

  async updateShipmentStatus(orderId: string, shipmentStatus: string): Promise<void> {
    await this.db
      .update(schema.salesOrders)
      .set({ shipmentStatus })
      .where(eq(schema.salesOrders.id, orderId));
  }

  async findOrderAttachments(salesOrderId: string) {
    return await this.db
      .select()
      .from(schema.salesOrderAttachments)
      .where(eq(schema.salesOrderAttachments.salesOrderId, salesOrderId));
  }

  async existsOrder(id: string) {
    const res = await this.db
      .select()
      .from(schema.salesOrders)
      .where(eq(schema.salesOrders.id, id))
      .limit(1);
    return res.length > 0;
  }

  async insertOrder(data: typeof schema.salesOrders.$inferInsert) {
    await this.db.insert(schema.salesOrders).values(data);
  }

  async insertOrderItem(data: typeof schema.salesOrderItems.$inferInsert) {
    await this.db.insert(schema.salesOrderItems).values(data);
  }

  // Item7残課題2-5: 引当実行結果(不足分)を明細へ反映する
  async updateOrderItemBackorder(orderItemId: string, backorderedQuantity: number) {
    await this.db
      .update(schema.salesOrderItems)
      .set({ backorderedQuantity })
      .where(eq(schema.salesOrderItems.id, orderItemId));
  }

  // Item7残課題2-5: 削除対象の明細が倉庫単位引当(sales_order_item_reservations)を
  // 持っている場合、明細行を削除する前にwarehouse_stock_reservationsのカウンタを解放する。
  // 明細のDELETE自体は(通常更新/CSV再インポート/承認確定の複数箇所から)delete→再insertの
  // パターンで呼ばれるため、ここで解放しないとカウンタだけが解放されずに残り続ける
  // (quote_items側で見つかったFK制約違反バグと同種の問題への予防的対応。ただしこちらはFK制約
  // 自体はonDelete:cascadeのためエラーにはならず、静かにカウンタが残留するだけの違いがある)
  // Item7残課題2-5フォローアップ6: skipReservationRelease=trueの場合、カウンタの解放を行わない
  // (承認済み受注への変更申請の承認確定時専用。申請提出時点で既に旧引当を解放・新引当を
  // 確保済みのため、ここでもう一度解放すると二重解放になってしまう)
  // Item7残課題6: item_shipment_items/item_shipment_instruction_items/sales_invoice_itemsの
  // salesOrderItemId(sourceOrderItemId)はsalesOrderItems.idへのFK(onDelete指定なし=RESTRICT)
  // のため、出荷指示/出庫/売上計上が紐づく受注の明細を削除しようとするとDBレベルで例外が
  // 発生してしまう。削除処理を始める前に呼び出し元で検知し、分かりやすいエラーメッセージで
  // ブロックする(または再インポート時は明細を保持する)ためのチェック。
  // 元は出荷指示/出庫のみを見ていたが、sales_invoice_items(売上計上済み明細)を見落としており
  // 実際にはそちらのFK制約でも同じ例外が発生していたため、あわせてチェックするよう拡張した
  // CSV取込の明細ID(lineId)の検証用: その明細IDを持つ受注のID(無ければnull)
  // TSK-016: CSV の取込で、明細ID → 受注ID をまとめて読む(findOrderIdOfItem の代わり。IN 句は80件ずつ)
  async findOrderIdsOfItems(salesOrderItemIds: string[]): Promise<Map<string, string>> {
    const rows = await fetchInChunks(salesOrderItemIds, (chunk) =>
      this.db
        .select({ id: schema.salesOrderItems.id, salesOrderId: schema.salesOrderItems.salesOrderId })
        .from(schema.salesOrderItems)
        .where(inArray(schema.salesOrderItems.id, chunk)),
    );
    return new Map(rows.map((row) => [row.id, row.salesOrderId]));
  }

  // TSK-016: CSV の取込で、受注の明細をまとめて読む
  async findOrderItemsByOrderIds(salesOrderIds: string[]) {
    return fetchInChunks(salesOrderIds, (chunk) =>
      this.db.select().from(schema.salesOrderItems).where(inArray(schema.salesOrderItems.salesOrderId, chunk)),
    );
  }

  // TSK-016: CSV の取込で、出庫・出荷指示・売上から参照されている受注明細の ID をまとめて読む(hasDownstreamItemReferences と同じ条件)
  // BUG-155: 受注の CSV 取込で、既存の受注の見積番号(ヘッダー)をまとめて読む(存在しない ID は Map に入らない)
  async findOrderSourceQuoteIdsByIds(salesOrderIds: string[]): Promise<Map<string, string | null>> {
    const rows = await fetchInChunks(salesOrderIds, (chunk) =>
      this.db
        .select({ id: schema.salesOrders.id, sourceQuoteId: schema.salesOrders.sourceQuoteId })
        .from(schema.salesOrders)
        .where(inArray(schema.salesOrders.id, chunk)),
    );
    return new Map(rows.map((row) => [row.id, row.sourceQuoteId]));
  }

  // TSK-023: 承認機能が有効な間の CSV 取込で、既存の受注の状態を ID ごとにまとめて読む(存在しない ID は Map に入らない)
  async findOrderStatusesByIds(salesOrderIds: string[]): Promise<Map<string, string | null>> {
    const rows = await fetchInChunks(salesOrderIds, (chunk) =>
      this.db
        .select({ id: schema.salesOrders.id, status: schema.salesOrders.status })
        .from(schema.salesOrders)
        .where(inArray(schema.salesOrders.id, chunk)),
    );
    return new Map(rows.map((row) => [row.id, row.status]));
  }

  async findDownstreamReferencedItemIds(salesOrderItemIds: string[]): Promise<Set<string>> {
    const [shipmentRows, instructionRows, invoiceRows] = await Promise.all([
      fetchInChunks(salesOrderItemIds, (chunk) =>
        this.db
          .select({ id: schema.itemShipmentItems.salesOrderItemId })
          .from(schema.itemShipmentItems)
          .where(inArray(schema.itemShipmentItems.salesOrderItemId, chunk)),
      ),
      fetchInChunks(salesOrderItemIds, (chunk) =>
        this.db
          .select({ id: schema.itemShipmentInstructionItems.salesOrderItemId })
          .from(schema.itemShipmentInstructionItems)
          .where(inArray(schema.itemShipmentInstructionItems.salesOrderItemId, chunk)),
      ),
      fetchInChunks(salesOrderItemIds, (chunk) =>
        this.db
          .select({ id: schema.salesInvoiceItems.sourceOrderItemId })
          .from(schema.salesInvoiceItems)
          .where(inArray(schema.salesInvoiceItems.sourceOrderItemId, chunk)),
      ),
    ]);
    return new Set([...shipmentRows, ...instructionRows, ...invoiceRows].map((row) => row.id).filter((id): id is string => !!id));
  }

  // TSK-016: CSV の取込で、受注明細の引当をまとめて読む(deleteOrderItems の引当の解放で使う)
  async findReservationsByOrderItemIds(salesOrderItemIds: string[]) {
    return fetchInChunks(salesOrderItemIds, (chunk) =>
      this.db
        .select({
          salesOrderItemId: schema.salesOrderItemReservations.salesOrderItemId,
          warehouseId: schema.salesOrderItemReservations.warehouseId,
          reservedQuantity: schema.salesOrderItemReservations.reservedQuantity,
        })
        .from(schema.salesOrderItemReservations)
        .where(inArray(schema.salesOrderItemReservations.salesOrderItemId, chunk)),
    );
  }

  async findOrderIdOfItem(salesOrderItemId: string): Promise<string | null> {
    const rows = await this.db
      .select({ salesOrderId: schema.salesOrderItems.salesOrderId })
      .from(schema.salesOrderItems)
      .where(eq(schema.salesOrderItems.id, salesOrderItemId))
      .limit(1);
    return rows[0]?.salesOrderId ?? null;
  }

  async hasDownstreamItemReferences(salesOrderItemIds: string[]): Promise<boolean> {
    if (salesOrderItemIds.length === 0) return false;
    const [shipmentRows, instructionRows, invoiceRows] = await Promise.all([
      this.db
        .select({ id: schema.itemShipmentItems.id })
        .from(schema.itemShipmentItems)
        .where(inJsonList(schema.itemShipmentItems.salesOrderItemId, salesOrderItemIds))
        .limit(1),
      this.db
        .select({ id: schema.itemShipmentInstructionItems.id })
        .from(schema.itemShipmentInstructionItems)
        .where(inJsonList(schema.itemShipmentInstructionItems.salesOrderItemId, salesOrderItemIds))
        .limit(1),
      this.db
        .select({ id: schema.salesInvoiceItems.id })
        .from(schema.salesInvoiceItems)
        .where(inJsonList(schema.salesInvoiceItems.sourceOrderItemId, salesOrderItemIds))
        .limit(1),
    ]);
    return shipmentRows.length > 0 || instructionRows.length > 0 || invoiceRows.length > 0;
  }

  // TSK-016: prefetched(この受注の明細と、その引当。まとめて読んだもの)を渡すと、DB から読まない
  async deleteOrderItems(
    salesOrderId: string,
    options?: {
      skipReservationRelease?: boolean;
      prefetched?: {
        items: Array<{ id: string; itemId: string | null }>;
        reservations: Array<{ salesOrderItemId: string; warehouseId: string; reservedQuantity: number }>;
      };
    },
  ) {
    const targetItems =
      options?.prefetched?.items ??
      (await this.db
        .select({ id: schema.salesOrderItems.id, itemId: schema.salesOrderItems.itemId })
        .from(schema.salesOrderItems)
        .where(eq(schema.salesOrderItems.salesOrderId, salesOrderId)));
    const targetIds = targetItems.map((row) => row.id);
    const itemIdByOrderItemId = new Map(targetItems.map((row) => [row.id, row.itemId]));

    if (targetIds.length > 0 && !options?.skipReservationRelease) {
      const reservations =
        options?.prefetched?.reservations ??
        (await this.db
          .select({
            salesOrderItemId: schema.salesOrderItemReservations.salesOrderItemId,
            warehouseId: schema.salesOrderItemReservations.warehouseId,
            reservedQuantity: schema.salesOrderItemReservations.reservedQuantity,
          })
          .from(schema.salesOrderItemReservations)
          .where(inJsonList(schema.salesOrderItemReservations.salesOrderItemId, targetIds)));

      const now = new Date();
      for (const r of reservations) {
        const itemId = itemIdByOrderItemId.get(r.salesOrderItemId);
        if (!itemId) continue;
        await this.db
          .update(schema.warehouseStockReservations)
          .set({
            reservedQuantity: sql`MAX(ROUND(${schema.warehouseStockReservations.reservedQuantity} - ${roundQuantity(r.reservedQuantity)}, 3), 0)`,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.warehouseStockReservations.itemId, itemId),
              eq(schema.warehouseStockReservations.warehouseId, r.warehouseId),
            ),
          );
      }
    }

    await this.db
      .delete(schema.salesOrderItems)
      .where(eq(schema.salesOrderItems.salesOrderId, salesOrderId));
  }

  // 2026-10-18: 保存内容の明細から明細行を組み立てる。この受注に既にある明細ID(item.id)を持つ明細は
  // そのIDを使い(=既存明細の更新)、それ以外は新しいIDで追加する(quote.repository.tsのbuildItemSyncWritesと同じ方針)
  async buildSyncedItemRows(
    salesOrderId: string,
    items: Array<SalesOrderItemInput & { id?: string | null }>,
  ): Promise<SalesOrderItemRow[]> {
    const existingIds = new Set((await this.findOrderItemIds(salesOrderId)).map((row) => row.id));
    return items.map((item, index) => {
      const isKept = !!item.id && existingIds.has(item.id);
      return buildSalesOrderItemInsertRow({ ...item, lineId: isKept ? item.id : null }, salesOrderId, index);
    });
  }

  private async findOrderItemIds(salesOrderId: string) {
    return await this.db
      .select({ id: schema.salesOrderItems.id, itemId: schema.salesOrderItems.itemId })
      .from(schema.salesOrderItems)
      .where(eq(schema.salesOrderItems.salesOrderId, salesOrderId));
  }

  // 削除しようとしている受注明細を参照している伝票の種類(参照が無ければ空配列)。
  // いずれもFK(onDelete指定なし)のため、参照されたまま削除するとDBエラーになる
  async findItemReferencesForRemoval(salesOrderItemIds: string[]): Promise<string[]> {
    if (salesOrderItemIds.length === 0) return [];
    const exists = async (
      table: typeof schema.orderItems | typeof schema.purchaseRequestItems | typeof schema.itemShipmentInstructionItems | typeof schema.itemShipmentItems | typeof schema.salesInvoiceItems,
      column: SQLiteColumn,
    ) =>
      (await this.db.select({ id: table.id }).from(table).where(inJsonList(column, salesOrderItemIds)).limit(1)).length > 0;
    const checks: Array<[string, Promise<boolean>]> = [
      ["発注", exists(schema.orderItems, schema.orderItems.salesOrderItemId)],
      ["購買申請", exists(schema.purchaseRequestItems, schema.purchaseRequestItems.salesOrderItemId)],
      ["出荷指示", exists(schema.itemShipmentInstructionItems, schema.itemShipmentInstructionItems.salesOrderItemId)],
      ["出庫", exists(schema.itemShipmentItems, schema.itemShipmentItems.salesOrderItemId)],
      ["売上", exists(schema.salesInvoiceItems, schema.salesInvoiceItems.sourceOrderItemId)],
    ];
    const results = await Promise.all(checks.map(([, p]) => p));
    return checks.filter((_, i) => results[i]).map(([label]) => label);
  }

  // 2026-10-18: 明細IDを保ったまま、受注の明細を保存内容(rows、buildSyncedItemRowsで組み立てたもの)に合わせる書き込みを
  // 組み立てる(まだ実行しない)。以前は明細を全件削除して新しいIDで入れ直していたため、発注・購買申請・出荷・売上から
  // 参照されている受注を保存するとFK制約違反(500)になり、つながりも保存のたびに切れていた。
  // - 保存内容に無い明細は削除する。他の伝票から参照されている明細の削除は400で止める
  // - 倉庫単位の引当の記録(ledger)は既存明細の分をすべて消す(呼び出し元が保存後の明細で引当をやり直す/書き直す)。
  //   releaseReservations=true なら、その記録の数量を在庫の引当カウンタからも解放する(従来のdeleteOrderItemsと同じ)。
  //   変更申請の承認確定時はカウンタを申請提出時に調整済みのためfalseにする(従来のskipReservationReleaseと同じ)
  // - 更新する明細の入荷待ち数量(backorderedQuantity)は、行に値が無ければ0に戻す(入れ直していた従来と同じ)
  async buildItemSyncWrites(
    salesOrderId: string,
    rows: SalesOrderItemRow[],
    options: { releaseReservations: boolean },
  ): Promise<BatchItem<"sqlite">[]> {
    const existing = await this.findOrderItemIds(salesOrderId);
    const existingIds = existing.map((row) => row.id);
    const keptIds = new Set(rows.map((row) => row.id).filter((id) => existingIds.includes(id)));
    const removedIds = existingIds.filter((id) => !keptIds.has(id));

    const referencedBy = await this.findItemReferencesForRemoval(removedIds);
    if (referencedBy.length > 0) {
      throw new BadRequestError(
        `${referencedBy.join("・")}から参照されている受注明細は削除できません(明細を残したまま数量などを変更してください)`,
      );
    }

    const writes: BatchItem<"sqlite">[] = [];
    if (existingIds.length > 0) {
      if (options.releaseReservations) {
        const itemIdByOrderItemId = new Map(existing.map((row) => [row.id, row.itemId]));
        const reservations = await this.db
          .select({
            salesOrderItemId: schema.salesOrderItemReservations.salesOrderItemId,
            warehouseId: schema.salesOrderItemReservations.warehouseId,
            reservedQuantity: schema.salesOrderItemReservations.reservedQuantity,
          })
          .from(schema.salesOrderItemReservations)
          .where(inJsonList(schema.salesOrderItemReservations.salesOrderItemId, existingIds));
        const now = new Date();
        for (const r of reservations) {
          const itemId = itemIdByOrderItemId.get(r.salesOrderItemId);
          if (!itemId) continue;
          writes.push(
            this.db
              .update(schema.warehouseStockReservations)
              .set({
                reservedQuantity: sql`MAX(ROUND(${schema.warehouseStockReservations.reservedQuantity} - ${roundQuantity(r.reservedQuantity)}, 3), 0)`,
                updatedAt: now,
              })
              .where(
                and(
                  eq(schema.warehouseStockReservations.itemId, itemId),
                  eq(schema.warehouseStockReservations.warehouseId, r.warehouseId),
                ),
              ),
          );
        }
      }
      writes.push(
        this.db
          .delete(schema.salesOrderItemReservations)
          .where(inJsonList(schema.salesOrderItemReservations.salesOrderItemId, existingIds)),
      );
    }
    if (removedIds.length > 0) {
      writes.push(this.db.delete(schema.salesOrderItems).where(inJsonList(schema.salesOrderItems.id, removedIds)));
    }
    for (const row of rows) {
      if (keptIds.has(row.id)) {
        const { id: rowId, ...values } = row;
        writes.push(
          this.db
            .update(schema.salesOrderItems)
            .set({ ...values, backorderedQuantity: row.backorderedQuantity ?? 0 })
            .where(eq(schema.salesOrderItems.id, rowId)),
        );
      } else {
        writes.push(this.db.insert(schema.salesOrderItems).values(row));
      }
    }
    return writes;
  }

  // BUG-048: 承認済みの受注の変更申請の承認時に、ヘッダーの更新・明細の更新(2026-10-18から明細IDを保つ)・引当の記録(ledger)・履歴を1回の batch で書き込む。
  // 在庫の引当の数(カウンタ)は申請の提出時に調整済みのため、ここでは触らない(deleteOrderItems の skipReservationRelease と同じ)。
  // itemRows が null なら明細は変えない
  async applyApprovedUpdate(
    salesOrderId: string,
    header: Partial<typeof schema.salesOrders.$inferInsert>,
    itemRows: SalesOrderItemRow[] | null,
    ledgerRows: (typeof schema.salesOrderItemReservations.$inferInsert)[],
    history: typeof schema.salesOrderHistoryLogs.$inferInsert,
  ) {
    const statements: BatchItem<"sqlite">[] = [
      this.db.update(schema.salesOrders).set(header).where(eq(schema.salesOrders.id, salesOrderId)),
    ];
    if (itemRows) {
      // 2026-10-18: 明細IDを保ったまま更新する(引当カウンタは申請提出時に調整済みのため解放しない)
      statements.push(...(await this.buildItemSyncWrites(salesOrderId, itemRows, { releaseReservations: false })));
      for (const row of ledgerRows) statements.push(this.db.insert(schema.salesOrderItemReservations).values(row));
    }
    statements.push(this.db.insert(schema.salesOrderHistoryLogs).values(history));
    await this.db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }

  async insertOrderAttachment(data: typeof schema.salesOrderAttachments.$inferInsert) {
    await this.db.insert(schema.salesOrderAttachments).values(data);
  }

  // 2026-10-18(BUG-068): 保存で既存の添付の行(ID・種類・登録者)を保ったまま更新・削除するため(platform/r2/sync-attachments.ts)
  async updateOrderAttachment(attachmentId: string, data: Partial<typeof schema.salesOrderAttachments.$inferInsert>) {
    await this.db.update(schema.salesOrderAttachments).set(data).where(eq(schema.salesOrderAttachments.id, attachmentId));
  }

  async deleteOrderAttachmentsByIds(attachmentIds: string[]) {
    if (attachmentIds.length === 0) return;
    await this.db.delete(schema.salesOrderAttachments).where(inJsonList(schema.salesOrderAttachments.id, attachmentIds));
  }

  async deleteOrderAttachments(salesOrderId: string) {
    await this.db
      .delete(schema.salesOrderAttachments)
      .where(eq(schema.salesOrderAttachments.salesOrderId, salesOrderId));
  }

  async updateOrder(id: string, data: Partial<typeof schema.salesOrders.$inferInsert>) {
    await this.db
      .update(schema.salesOrders)
      .set(data)
      .where(eq(schema.salesOrders.id, id));
  }

  async insertHistoryLog(data: typeof schema.salesOrderHistoryLogs.$inferInsert) {
    await this.db.insert(schema.salesOrderHistoryLogs).values(data);
  }

  async deleteOrder(id: string) {
    await this.db.delete(schema.salesOrders).where(eq(schema.salesOrders.id, id));
  }

  async findAttachmentByIdAndOrderId(attachmentId: string, salesOrderId: string) {
    const res = await this.db
      .select()
      .from(schema.salesOrderAttachments)
      .where(
        and(
          eq(schema.salesOrderAttachments.id, attachmentId),
          eq(schema.salesOrderAttachments.salesOrderId, salesOrderId),
        ),
      )
      .limit(1);
    return res[0] || null;
  }

  // Item7: 与信確認用。指定取引先の承認済み(APPROVED)受注の合計金額を返す
  // (Item8実装前の近似値。excludeOrderIdは自身の再申請時に二重計上しないための除外用)
  async findApprovedOrderTotalByPartner(
    partnerId: string,
    excludeOrderId?: string,
  ): Promise<number> {
    const conditions = [
      eq(schema.salesOrders.partnerId, partnerId),
      eq(schema.salesOrders.status, "APPROVED"),
    ];
    if (excludeOrderId) conditions.push(ne(schema.salesOrders.id, excludeOrderId));

    const result = await this.db
      .select({ value: sql<number>`COALESCE(SUM(${schema.salesOrders.totalAmount}), 0)` })
      .from(schema.salesOrders)
      .where(and(...conditions));
    return Number(result[0]?.value || 0);
  }

  // Item7: 与信確認用に取引先のcreditLimitのみ取得する
  async findPartnerById(partnerId: string) {
    return findPartnerById(this.db, partnerId);
  }

  // PDF生成用 取引先および担当ユーザー結合取得(quote.repository.ts findQuoteWithPartnerと同型)
  async findOrderWithPartner(id: string) {
    return await this.db
      .select({
        salesOrders: schema.salesOrders,
        partners: schema.partners,
        users: schema.users,
        departmentName: schema.departments.name,
      })
      .from(schema.salesOrders)
      .leftJoin(schema.partners, eq(schema.salesOrders.partnerId, schema.partners.id))
      .leftJoin(
        schema.users,
        eq(schema.salesOrders.salesPersonEmployeeNumber, schema.users.employeeNumber),
      )
      .leftJoin(schema.userRoles, eq(schema.users.id, schema.userRoles.userId))
      .leftJoin(
        schema.departments,
        eq(schema.userRoles.departmentSurrogateId, schema.departments.surrogateId),
      )
      .where(eq(schema.salesOrders.id, id))
      .limit(1);
  }

  async findUserByEmployeeNumber(empNo: string) {
    return findUserByEmployeeNumber(this.db, empNo);
  }

  async findTaxCategoryRates(): Promise<Map<string, number>> {
    return findTaxCategoryRates(this.db);
  }

  async findUnitNames(): Promise<Map<string, string>> {
    return findUnitNames(this.db);
  }

  async findMailTemplate(id: string) {
    return findMailTemplate(this.db, id);
  }

  async findApprovedOrdersByIds(orderIds: string[]) {
    return await this.db
      .select()
      .from(schema.salesOrders)
      .where(and(inJsonList(schema.salesOrders.id, orderIds), eq(schema.salesOrders.status, "APPROVED")));
  }

  async findLatestPdfAttachment(salesOrderId: string) {
    const res = await this.db
      .select()
      .from(schema.salesOrderAttachments)
      .where(
        and(
          eq(schema.salesOrderAttachments.salesOrderId, salesOrderId),
          eq(schema.salesOrderAttachments.fileType, "PDF"),
        ),
      )
      .orderBy(desc(schema.salesOrderAttachments.uploadedAt))
      .limit(1);
    return res[0] || null;
  }

  async findActiveContactsByPartnerId(partnerId: string) {
    return findActiveContactsByPartnerId(this.db, partnerId, "sales_order");
  }

  // CSV用全件データ取得
  // PERF-14: 一覧と同じ検索条件で伝票を絞る(条件は伝票に対するもの。明細は絞らず、伝票の全行を出す)
  async findExportOrdersWithDetails(params: SearchOrdersQuery = {}) {
    return await this.db
      .select()
      .from(schema.salesOrders)
      .leftJoin(schema.salesOrderItems, eq(schema.salesOrders.id, schema.salesOrderItems.salesOrderId))
      .where(combineConditions(this.buildOrderConditions(params)))
      // PERF-14: 上限+1 行まで取得(超えたら service で 400)
      .orderBy(asc(schema.salesOrders.id), asc(schema.salesOrderItems.sortOrder))
      .limit(LIST_CSV_FETCH_LIMIT);
  }

  // 見積ヘッダー Upsert (CSVインポート用)
  async upsertOrderFromCsv(data: typeof schema.salesOrders.$inferInsert) {
    await this.db
      .insert(schema.salesOrders)
      .values(data)
      .onConflictDoUpdate({
        target: schema.salesOrders.id,
        set: {
          title: data.title,
          partnerId: data.partnerId,
          sourceQuoteId: data.sourceQuoteId,
          companyDepartment: data.companyDepartment,
          orderDate: data.orderDate,
          status: data.status,
          totalAmount: data.totalAmount,
          taxAmount: data.taxAmount,
          memo: data.memo,
          terms: data.terms,
          salesPersonEmployeeNumber: data.salesPersonEmployeeNumber,
          inputPersonEmployeeNumber: data.inputPersonEmployeeNumber,
          // REQ-030 手順5: CSV に取引区分の列が無い時は今のまま
          ...(data.transactionType ? { transactionType: data.transactionType } : {}),
          updatedBy: data.updatedBy,
          updatedAt: data.updatedAt,
        },
      });
  }

  // 見積からの受注作成用: 見積ヘッダー・明細の取得(読み取り専用、quotesスキーマを直接参照)
  async findQuoteForOrderCreation(quoteId: string) {
    const res = await this.db
      .select()
      .from(schema.quotes)
      .where(eq(schema.quotes.id, quoteId))
      .limit(1);
    return res[0] || null;
  }

  async findQuoteItemsForOrderCreation(quoteId: string) {
    return await this.db
      .select()
      .from(schema.quoteItems)
      .where(eq(schema.quoteItems.quoteId, quoteId))
      .orderBy(asc(schema.quoteItems.sortOrder));
  }

  // BUG-148: 受注の作成で、見積の状態(失注・承認済みか)をまとめて確かめるための読み取り(IN 句は fetchInChunks で分割)
  async findQuotesStatusByIds(ids: string[]) {
    return fetchInChunks(ids, (chunk) =>
      this.db
        .select({ id: schema.quotes.id, status: schema.quotes.status })
        .from(schema.quotes)
        .where(inArray(schema.quotes.id, chunk)),
    );
  }

  // BUG-148: 見積明細 → 見積番号を、まとめて読む(明細IDから元の見積を引くため)
  async findQuoteItemsQuoteIdsByIds(ids: string[]) {
    return fetchInChunks(ids, (chunk) =>
      this.db
        .select({ id: schema.quoteItems.id, quoteId: schema.quoteItems.quoteId })
        .from(schema.quoteItems)
        .where(inArray(schema.quoteItems.id, chunk)),
    );
  }

  // BUG-059: 見積明細ごとの受注済み数量(その見積明細から作られた受注明細の数量の合計。受注の状態は問わない)
  async getOrderedQuantitiesByQuoteItemIds(quoteItemIds: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (quoteItemIds.length === 0) return result;
    const rows = await this.db
      .select({
        quoteItemId: schema.salesOrderItems.sourceQuoteItemId,
        orderedQuantity: sum(schema.salesOrderItems.quantity),
      })
      .from(schema.salesOrderItems)
      .where(inJsonList(schema.salesOrderItems.sourceQuoteItemId, quoteItemIds))
      .groupBy(schema.salesOrderItems.sourceQuoteItemId);
    for (const r of rows) {
      if (r.quoteItemId) result.set(r.quoteItemId, roundQuantity(r.orderedQuantity));
    }
    return result;
  }

  // Item7残課題2-5(#4): 在庫一覧でどの受注が引き当てているかのトレーサビリティ表示用。
  // 品目1件について、受注×倉庫の引当実績(sales_order_item_reservations)を取引先名付きで返す
  async findOrderReservationsByItemId(itemId: string) {
    return await this.db
      .select({
        salesOrderId: schema.salesOrders.id,
        salesOrderTitle: schema.salesOrders.title,
        partnerName: schema.partners.name,
        warehouseId: schema.salesOrderItemReservations.warehouseId,
        reservedQuantity: schema.salesOrderItemReservations.reservedQuantity,
      })
      .from(schema.salesOrderItemReservations)
      .innerJoin(
        schema.salesOrderItems,
        eq(schema.salesOrderItems.id, schema.salesOrderItemReservations.salesOrderItemId),
      )
      .innerJoin(schema.salesOrders, eq(schema.salesOrders.id, schema.salesOrderItems.salesOrderId))
      .leftJoin(schema.partners, eq(schema.partners.id, schema.salesOrders.partnerId))
      .where(eq(schema.salesOrderItems.itemId, itemId));
  }
}
