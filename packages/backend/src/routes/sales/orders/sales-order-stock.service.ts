import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { WarehouseStockReservationRepository, retryBackorderedItems } from "../../../platform/inventory/warehouse-stock-reservation.repository";
import { roundQuantity, sumQuantities } from "../../../platform/quantity/quantity";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { SalesOrderRepository } from "./sales-order.repository";
import { RESOURCE_KEY } from "./sales-order-constants";
import type { AppContext } from "../../../platform/http/app-context";

// 受注の在庫引当(バックオーダーの再引当)と、品目から引当元の受注を探す処理
export class SalesOrderStockService {
  private repo: SalesOrderRepository;

  constructor(repo: SalesOrderRepository) {
    this.repo = repo;
  }

  // Item7残課題2-5: バックオーダー(引当できなかった残数量)の手動再引当。
  // 入庫等で在庫が増えた後、在庫一覧/受注画面から呼ぶ。常に自動FIFO割当のみ行う
  async retryBackorder(c: AppContext, id: string) {
    const order = await this.repo.findOrderById(id);
    if (!order) throw new NotFoundError("対象の受注が見つかりません");
    if (order.status !== "APPROVED") {
      throw new BadRequestError("確定済みの受注のみ再引当を試みることができます");
    }

    const orderItems = await this.repo.findOrderItems(id);
    const backorderedItems = orderItems.filter((item: any) => (item.backorderedQuantity || 0) > 0);
    if (backorderedItems.length === 0) {
      return { success: true, message: "対象のバックオーダー(引当不足)はありません", resolvedCount: 0 };
    }

    const warehouseReservationRepo = new WarehouseStockReservationRepository(c.env.DB);
    const results = await retryBackorderedItems(warehouseReservationRepo, backorderedItems, new Date());

    let resolvedCount = 0;
    let stillBackorderedCount = 0;
    for (const item of backorderedItems) {
      const result = results.get(item.id);
      const reservedNow = result ? sumQuantities(result.reservations.map((r) => r.quantity)) : 0;
      const newBackorder = Math.max(roundQuantity((item.backorderedQuantity || 0) - reservedNow), 0);
      await this.repo.updateOrderItemBackorder(item.id, newBackorder);
      if (newBackorder <= 0) resolvedCount++;
      else stillBackorderedCount++;
    }

    c.executionCtx.waitUntil(
      logAuditEvent(c, "RETRY_BACKORDER_SALES_ORDER", RESOURCE_KEY, id, null, {
        resolvedCount,
        stillBackorderedCount,
      }),
    );

    return {
      success: true,
      message:
        stillBackorderedCount === 0
          ? `バックオーダーをすべて解消しました(${resolvedCount}件)`
          : `一部のバックオーダーを解消しました(解消: ${resolvedCount}件 / 未解消: ${stillBackorderedCount}件)`,
      resolvedCount,
      stillBackorderedCount,
    };
  }

  // Item7残課題2-5(#4): 在庫一覧画面から、品目の引当元受注をトレースする
  async getOrderReservationsForItem(itemId: string) {
    return this.repo.findOrderReservationsByItemId(itemId);
  }
}
