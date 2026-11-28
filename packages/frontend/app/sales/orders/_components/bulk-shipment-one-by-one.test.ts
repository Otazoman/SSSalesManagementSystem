import { describe, it, expect } from "vitest";
import {
  fetchBulkShipmentPlanOneByOne,
  executeBulkShipmentOneByOne,
  bulkShipmentExecuteMessage,
  type BulkExecuteOrderResult,
} from "./bulk-shipment-one-by-one";
import type { BulkPlanOrderResult } from "../_types";

const created = (orderId: string): BulkExecuteOrderResult => ({
  orderId,
  instruction: { status: "CREATED", headerId: `SI-${orderId}` },
  shipment: null,
});

describe("TSK-016: 出荷指示/出庫の一括作成を受注1件ずつ送る", () => {
  it("プレビューは受注を1件ずつ送って集める", async () => {
    const sent: string[][] = [];
    const plans = await fetchBulkShipmentPlanOneByOne(["O1", "O2"], async (ids) => {
      sent.push(ids);
      return { results: ids.map((orderId) => ({ orderId }) as unknown as BulkPlanOrderResult) };
    });
    expect(sent).toEqual([["O1"], ["O2"]]);
    expect(plans.map((p) => p.orderId)).toEqual(["O1", "O2"]);
  });

  it("作成は受注を1件ずつ送り、件数のメッセージはサーバーと同じ文言", async () => {
    const sent: string[][] = [];
    const message = await executeBulkShipmentOneByOne(["O1", "O2", "O3"], async (ids) => {
      sent.push(ids);
      if (ids[0] === "O3") return { results: [{ orderId: "O3", instruction: null, shipment: { status: "FAILED", error: "在庫不足" } }] };
      return { results: [created(ids[0])] };
    });
    expect(sent).toEqual([["O1"], ["O2"], ["O3"]]);
    expect(message).toBe("一括作成が完了しました(出荷指示: 成功2/失敗0、出庫: 成功0/失敗1)");
  });

  it("送信が失敗したら止め、それまでの結果を付ける", async () => {
    await expect(
      executeBulkShipmentOneByOne(["O1", "O2"], async (ids) => {
        if (ids[0] === "O2") throw new Error("権限がありません");
        return { results: [created(ids[0])] };
      }),
    ).rejects.toThrow(`権限がありません(2件のうち2件目で止まりました。それまでの結果: ${bulkShipmentExecuteMessage([created("O1")])})`);
  });
});
