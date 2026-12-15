import { SalesOrderRepository } from "./sales-order.repository";
import { WarehouseStockReservationRepository } from "../../../platform/inventory/warehouse-stock-reservation.repository";
import { isOutsideInventoryLine } from "../../../platform/inventory/service-items";
import { WarehousesRepository } from "../../master/warehouses/warehouses.repository";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { roundQuantity, sumQuantities } from "../../../platform/quantity/quantity";

export interface ShipmentProgressWarehouseBreakdown {
  warehouseId: string;
  warehouseName: string;
  warehouseType: string;
  reservedQuantity: number;
}

export interface ShipmentProgressItem {
  salesOrderItemId: string;
  itemId: string | null;
  itemName: string | null;
  inputType: string | null;
  quantity: number;
  shippedQuantity: number;
  remainingQuantity: number;
  reservations: ShipmentProgressWarehouseBreakdown[];
  // BUG-109: 直送の発注とつながる明細。発注の「直送完了」で出荷するため、出荷指示・出庫の対象にしない
  isDirectShipment: boolean;
}

// Item7残課題6: 受注→出荷指示/出庫の消込連携。既存のsales-order-csv.service.ts等と同じ、
// SalesOrderRepositoryを受け取ってsales-order.service.tsのfacadeに合成される構成
export class SalesOrderShipmentService {
  constructor(private repo: SalesOrderRepository) {}

  async getShipmentProgress(orderId: string, d1: D1Database): Promise<ShipmentProgressItem[]> {
    const order = await this.repo.findOrderById(orderId);
    if (!order) throw new NotFoundError("対象の受注が見つかりません");

    // BUG-065: サービス品目(役務)は在庫を持たず出荷しないため、出荷の残数量(出荷指示・出庫の作成用)に含めない
    const allItems = await this.repo.findOrderItems(orderId);
    const serviceItemIds = await this.repo.findServiceItemIds(allItems.map((i) => i.itemId));
    // REQ-011(1): 品目マスタに無い明細(直接入力)も含めない
    const items = allItems.filter((i) => !isOutsideInventoryLine(i, serviceItemIds));
    const itemIds = items.map((i) => i.id);

    const warehouseReservationRepo = new WarehouseStockReservationRepository(d1);
    const [shippedRows, reservationRows, directItemIds] = await Promise.all([
      this.repo.getShippedQuantitiesByOrderItemIds(itemIds),
      warehouseReservationRepo.findReservationsByOrderItemIds(itemIds),
      this.repo.findDirectShipmentOrderItemIds(itemIds),
    ]);

    const shippedByItemId = new Map(shippedRows.map((r) => [r.salesOrderItemId, r.shippedQuantity]));

    const warehousesRepo = new WarehousesRepository(d1);
    const warehouseCache = new Map<string, { name: string; warehouseType: string }>();
    const resolveWarehouse = async (warehouseId: string) => {
      if (!warehouseCache.has(warehouseId)) {
        const wh = await warehousesRepo.findById(warehouseId);
        warehouseCache.set(warehouseId, {
          name: wh?.name || warehouseId,
          warehouseType: wh?.warehouseType || "INTERNAL",
        });
      }
      return warehouseCache.get(warehouseId)!;
    };

    const reservationsByItemId = new Map<string, ShipmentProgressWarehouseBreakdown[]>();
    for (const r of reservationRows) {
      const wh = await resolveWarehouse(r.warehouseId);
      const list = reservationsByItemId.get(r.salesOrderItemId) || [];
      list.push({
        warehouseId: r.warehouseId,
        warehouseName: wh.name,
        warehouseType: wh.warehouseType,
        reservedQuantity: r.reservedQuantity,
      });
      reservationsByItemId.set(r.salesOrderItemId, list);
    }

    return items.map((item) => {
      const shippedQuantity = shippedByItemId.get(item.id) || 0;
      return {
        salesOrderItemId: item.id,
        itemId: item.itemId,
        itemName: item.itemName,
        inputType: item.inputType,
        quantity: item.quantity,
        shippedQuantity,
        remainingQuantity: Math.max(roundQuantity(item.quantity - shippedQuantity), 0),
        reservations: reservationsByItemId.get(item.id) || [],
        isDirectShipment: directItemIds.has(item.id),
      };
    });
  }

  // 出荷指示・出庫の明細作成時、対応する受注明細の残数量(受注数量-既出荷数量)を
  // 超えていないか検証する(超過時はエラーでブロックする、ユーザー確認済み)。
  // BUG-109: 直送の明細は出荷指示・出庫の対象外。発注の直送完了から呼ぶ時だけ allowDirectShipment を付ける
  async validateRemainingQuantity(
    salesOrderItemId: string,
    requestedQuantity: number,
    options: { allowDirectShipment?: boolean } = {},
    // BUG-166: preloaded を渡すと、呼び出し元がまとめて読んだ値を使い(明細ごとに読まない)、判定の順番と文言は同じ。省略時は従来どおり読む
    preloaded?: {
      orderItem: { itemId: string | null; inputType: string | null; quantity: number };
      isServiceItem: boolean;
      shippedQuantity: number;
    },
  ): Promise<void> {
    const orderItem = preloaded?.orderItem ?? (await this.repo.findOrderItemById(salesOrderItemId));
    if (!orderItem) {
      throw new NotFoundError(`受注明細が見つかりません: ${salesOrderItemId}`);
    }
    // BUG-065: サービス品目(役務)は出荷の対象外
    // REQ-011(1): 品目マスタに無い明細(直接入力)も出荷の対象外
    if (orderItem.inputType === "DIRECT") {
      throw new BadRequestError(`受注明細[${salesOrderItemId}]は品目マスタに無いため、出荷の対象外です(一時保管で管理できます)`);
    }
    const isServiceItem = preloaded
      ? preloaded.isServiceItem
      : (await this.repo.findServiceItemIds([orderItem.itemId])).size > 0;
    if (isServiceItem) {
      throw new BadRequestError(`受注明細[${salesOrderItemId}]はサービス品目(役務)のため、出荷の対象外です`);
    }
    if (!options.allowDirectShipment && (await this.repo.findDirectShipmentOrderItemIds([salesOrderItemId])).size > 0) {
      throw new BadRequestError(
        `受注明細[${salesOrderItemId}]は直送の発注とつながっているため、出荷指示・出庫の対象外です(発注の「直送完了」で出荷します)`,
      );
    }
    const shippedQuantity = preloaded
      ? preloaded.shippedQuantity
      : ((await this.repo.getShippedQuantitiesByOrderItemIds([salesOrderItemId]))[0]?.shippedQuantity || 0);
    // TSK-015: 残数量は小数3桁に丸めて比べる
    const remaining = roundQuantity(orderItem.quantity - shippedQuantity);
    if (requestedQuantity > remaining) {
      throw new BadRequestError(
        `受注明細[${salesOrderItemId}]の残数量(${remaining})を超えています(指定数量: ${requestedQuantity})`,
      );
    }
  }

  // 全明細の受注数量合計と出荷済数量合計を比較し、sales_orders.shipment_statusを更新する
  async recalculateShipmentStatus(orderId: string): Promise<void> {
    // BUG-065: サービス品目(役務)は出荷しないため、出荷状況の判定に含めない
    const allItems = await this.repo.findOrderItems(orderId);
    const serviceItemIds = await this.repo.findServiceItemIds(allItems.map((i) => i.itemId));
    // REQ-011(1): 品目マスタに無い明細(直接入力)も含めない
    const items = allItems.filter((i) => !isOutsideInventoryLine(i, serviceItemIds));
    const itemIds = items.map((i) => i.id);
    const shippedRows = await this.repo.getShippedQuantitiesByOrderItemIds(itemIds);
    const shippedByItemId = new Map(shippedRows.map((r) => [r.salesOrderItemId, r.shippedQuantity]));

    // TSK-015: 合計は小数3桁に丸めて比べる(誤差で「出荷済み」にならないことを防ぐ)
    const totalOrdered = sumQuantities(items.map((i) => i.quantity));
    const totalShipped = sumQuantities(items.map((i) => Math.min(shippedByItemId.get(i.id) || 0, i.quantity)));

    const nextStatus =
      totalShipped <= 0 ? "NOT_SHIPPED" : totalShipped >= totalOrdered ? "SHIPPED" : "PARTIALLY_SHIPPED";
    await this.repo.updateShipmentStatus(orderId, nextStatus);
  }
}
