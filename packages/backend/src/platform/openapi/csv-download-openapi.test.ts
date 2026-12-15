import { describe, it, expect } from "vitest";
import { generateSpecs } from "hono-openapi";
import { salesOrdersRouter } from "../../routes/sales/orders/index";
import { billingRouter } from "../../routes/sales/billing/index";
import { paymentRouter } from "../../routes/purchase/payment/index";

// PERF-14: CSV ダウンロードの OpenAPI に、一覧と同じ検索条件(query)のパラメータが載る
type Operation = { parameters?: { name: string; in: string }[]; description?: string; responses: Record<string, { description: string }> };

describe("PERF-14: CSV ダウンロードの OpenAPI の query パラメータ", () => {
  it("検索条件つきの CSV(受注・支払)は一覧と同じ query パラメータを載せる", async () => {
    const orders = (await generateSpecs(salesOrdersRouter)) as { paths: Record<string, { get: Operation }> };
    const names = orders.paths["/csv-download"].get.parameters?.map((p) => p.name) ?? [];
    expect(names).toEqual(expect.arrayContaining(["partnerId", "status", "itemName", "sortBy", "sortOrder"]));
    expect(orders.paths["/csv-download"].get.parameters?.every((p) => p.in === "query")).toBe(true);

    const payment = (await generateSpecs(paymentRouter)) as { paths: Record<string, { get: Operation }> };
    expect(payment.paths["/csv-download"].get.parameters?.map((p) => p.name)).toEqual(
      expect.arrayContaining(["partnerId"]),
    );
  });

  it("検索条件を渡していない CSV(入金消込・支払消込)は従来どおり query パラメータを載せない", async () => {
    const receipts = (await generateSpecs(billingRouter)) as { paths: Record<string, { get: Operation }> };
    const receiptsOp = receipts.paths["/payment-receipts/csv-download"].get;
    expect(receiptsOp.parameters).toBeUndefined();
    expect(receiptsOp.description).toBeUndefined();
    expect(receiptsOp.responses["200"].description).toBe("BOM付きCSVファイル(text/csv)");

    const disbursements = (await generateSpecs(paymentRouter)) as { paths: Record<string, { get: Operation }> };
    expect(disbursements.paths["/disbursements/csv-download"].get.parameters).toBeUndefined();
  });
});
