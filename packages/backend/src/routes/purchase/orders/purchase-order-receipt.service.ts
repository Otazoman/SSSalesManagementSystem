import { PurchaseOrderRepository } from "./purchase-order.repository";
import { ReceiptsRepository } from "../../inventory/receipts/receipts.repository";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { isOutsideInventoryLine } from "../../../platform/inventory/service-items";
import { roundQuantity } from "../../../platform/quantity/quantity";

export interface ReceiptProgressItem {
  orderItemId: string;
  itemId: string | null;
  itemName: string | null;
  inputType: string | null;
  quantity: number;
  receivedQuantity: number;
  remainingQuantity: number;
}

// Item9: 発注→入荷の消込連携。sales-order-shipment.service.tsと同じ方針
// (SalesOrderRepository→ここではPurchaseOrderRepository+ReceiptsRepositoryのペアで合成される構成)
export class PurchaseOrderReceiptService {
  constructor(
    private repo: PurchaseOrderRepository,
    private receiptsRepo: ReceiptsRepository,
  ) {}

  async getReceiptProgress(orderId: string): Promise<ReceiptProgressItem[]> {
    const order = await this.repo.findOrderById(orderId);
    if (!order) throw new NotFoundError("対象の発注が見つかりません");

    // BUG-065: サービス品目(役務)は入荷しないため、入荷の残数量(入荷指示・入庫の作成用)に含めない
    const allItems = await this.repo.findOrderItems(orderId);
    const serviceItemIds = await this.repo.findServiceItemIds(allItems.map((i) => i.itemId));
    // REQ-011(1): 品目マスタに無い明細(直接入力)も含めない
    const items = allItems.filter((i) => !isOutsideInventoryLine(i, serviceItemIds));
    const itemIds = items.map((i) => i.id);

    const receivedRows = await this.receiptsRepo.getReceivedQuantitiesByOrderItemIds(itemIds);
    const receivedByItemId = new Map(receivedRows.map((r) => [r.orderItemId, r.receivedQuantity]));

    return items.map((item) => {
      const receivedQuantity = receivedByItemId.get(item.id) || 0;
      return {
        orderItemId: item.id,
        itemId: item.itemId,
        itemName: item.itemName,
        inputType: item.inputType,
        quantity: item.quantity,
        receivedQuantity,
        remainingQuantity: Math.max(roundQuantity(item.quantity - receivedQuantity), 0),
      };
    });
  }

  // 入庫明細作成時、対応する発注明細の残数量(発注数量-既入荷数量)を超えていないか検証する
  // (超過時はエラーでブロックする、受注→出荷指示/出庫と同じ方針)
  // BUG-166: preloaded を渡すと、呼び出し元がまとめて読んだ値を使い(明細ごとに読まない)、判定の順番と文言は同じ。省略時は従来どおり読む
  async validateRemainingQuantity(
    orderItemId: string,
    requestedQuantity: number,
    preloaded?: {
      orderItem: { itemId: string | null; inputType: string | null; quantity: number };
      isServiceItem: boolean;
      receivedQuantity: number;
    },
  ): Promise<void> {
    const orderItems = preloaded?.orderItem ?? (await this.repo.findOrderItemById(orderItemId));
    if (!orderItems) {
      throw new NotFoundError(`発注明細が見つかりません: ${orderItemId}`);
    }
    // BUG-065: サービス品目(役務)は入荷の対象外
    // REQ-011(1): 品目マスタに無い明細(直接入力)も入荷の対象外
    if (orderItems.inputType === "DIRECT") {
      throw new BadRequestError(`発注明細[${orderItemId}]は品目マスタに無いため、入荷の対象外です(一時保管で管理できます)`);
    }
    const isServiceItem = preloaded
      ? preloaded.isServiceItem
      : (await this.repo.findServiceItemIds([orderItems.itemId])).size > 0;
    if (isServiceItem) {
      throw new BadRequestError(`発注明細[${orderItemId}]はサービス品目(役務)のため、入荷の対象外です`);
    }
    const receivedQuantity = preloaded
      ? preloaded.receivedQuantity
      : ((await this.receiptsRepo.getReceivedQuantitiesByOrderItemIds([orderItemId]))[0]?.receivedQuantity || 0);
    // TSK-015: 残数量は小数3桁に丸めて比べる
    const remaining = roundQuantity(orderItems.quantity - receivedQuantity);
    if (requestedQuantity > remaining) {
      throw new BadRequestError(
        `発注明細[${orderItemId}]の残数量(${remaining})を超えています(指定数量: ${requestedQuantity})`,
      );
    }
  }
}
