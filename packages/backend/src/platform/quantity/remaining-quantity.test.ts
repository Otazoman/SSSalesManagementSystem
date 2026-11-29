import { describe, it, expect } from "vitest";
import { SalesOrderShipmentService } from "../../routes/sales/orders/sales-order-shipment.service";
import { PurchaseOrderReceiptService } from "../../routes/purchase/orders/purchase-order-receipt.service";
import { isFullyFulfilled } from "../../routes/progress/progress-completion";

// TSK-015 段階3: 残数量(受注数量 - 出荷済み など)は、引き算の誤差(0.3 - 0.1 = 0.19999999999999998)で
// 「残りちょうど」を指定しても超過と判定されないよう、小数3桁に丸めて比べる。
// 確かめたいのは数量の比較だけのため、保存先(repo)は必要な読み取りだけを返す偽物にする

function shipmentServiceWith(orderQuantity: number, shippedQuantity: number) {
  const repo = {
    findOrderItemById: async () => ({ id: "SOI-1", itemId: "ITEM-1", inputType: "MASTER", quantity: orderQuantity }),
    findServiceItemIds: async () => new Set<string>(),
    findDirectShipmentOrderItemIds: async () => new Set<string>(),
    getShippedQuantitiesByOrderItemIds: async () => [{ salesOrderItemId: "SOI-1", shippedQuantity }],
  };
  return new SalesOrderShipmentService(repo as never);
}

function receiptServiceWith(orderQuantity: number, receivedQuantity: number) {
  const repo = {
    findOrderItemById: async () => ({ id: "POI-1", itemId: "ITEM-1", inputType: "MASTER", quantity: orderQuantity }),
    findServiceItemIds: async () => new Set<string>(),
  };
  const receiptsRepo = {
    getReceivedQuantitiesByOrderItemIds: async () => [{ orderItemId: "POI-1", receivedQuantity }],
  };
  return new PurchaseOrderReceiptService(repo as never, receiptsRepo as never);
}

describe("TSK-015: 出荷の残数量", () => {
  it("受注 0.3・出荷済み 0.1 の時、残りの 0.2 を出荷できる", async () => {
    expect(0.3 - 0.1).not.toBe(0.2);
    await expect(shipmentServiceWith(0.3, 0.1).validateRemainingQuantity("SOI-1", 0.2)).resolves.toBeUndefined();
  });

  it("残りを本当に超える時(0.201)は、今までどおり止める", async () => {
    await expect(shipmentServiceWith(0.3, 0.1).validateRemainingQuantity("SOI-1", 0.201)).rejects.toThrow("残数量(0.2)を超えています");
  });
});

describe("TSK-015: 入荷の残数量", () => {
  it("発注 0.3・入荷済み 0.1 の時、残りの 0.2 を入荷できる", async () => {
    await expect(receiptServiceWith(0.3, 0.1).validateRemainingQuantity("POI-1", 0.2)).resolves.toBeUndefined();
  });

  it("残りを本当に超える時(0.201)は、今までどおり止める", async () => {
    await expect(receiptServiceWith(0.3, 0.1).validateRemainingQuantity("POI-1", 0.201)).rejects.toThrow("残数量(0.2)を超えています");
  });
});

describe("TSK-015: 進捗確認の「追加注残なし」", () => {
  it("計上済みが誤差を含む値(0.29999999999999993)でも、数量 0.3 に達していれば済みとする", () => {
    expect(isFullyFulfilled([{ id: "A", quantity: 0.3 }], new Map([["A", 0.7 - 0.4]]))).toBe(true);
  });

  it("本当に足りない時(0.299)は済みにしない", () => {
    expect(isFullyFulfilled([{ id: "A", quantity: 0.3 }], new Map([["A", 0.299]]))).toBe(false);
  });
});
