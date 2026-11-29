import { describe, it, expect } from "vitest";
import * as v from "valibot";
import { QUANTITY_DECIMALS_MESSAGE } from "./quantity";
import { QuoteItemSchema } from "../../routes/sales/quotes/quote.schema";
import { SalesOrderItemSchema, SalesOrderPayloadSchema } from "../../routes/sales/orders/sales-order.schema";
import { SalesInvoiceItemSchema } from "../../routes/sales/invoices/sales-invoice.schema";
import { ManualBillingItemSchema } from "../../routes/sales/billing/billing.schema";
import { PurchaseRequisitionItemSchema } from "../../routes/purchase/requisitions/purchase-requisition.schema";
import {
  PurchaseOrderItemSchema,
  PurchaseOrderPayloadSchema,
  DirectShipmentCompletionSchema,
} from "../../routes/purchase/orders/purchase-order.schema";
import { PurchaseRecognitionItemSchema } from "../../routes/purchase/recognitions/purchase-recognition.schema";
import { CreateStockTransferSchema, ReceiveStockTransferSchema } from "../../routes/inventory/transfers/transfers.schema";
import { receiptItemInputSchema } from "../../routes/inventory/receipts/receipts.schema";
import { shipmentItemInputSchema } from "../../routes/inventory/shipments/shipments.schema";
import {
  ReceiveTemporaryHoldingSchema,
  ReleaseTemporaryHoldingSchema,
  AdjustTemporaryHoldingSchema,
} from "../../routes/inventory/temporary-holdings/temporary-holdings.schema";
import { createReturnSchema } from "../../routes/inventory/returns/returns.schema";
import { createDisposalSchema } from "../../routes/inventory/disposals/disposals.schema";
import { createReclassificationSchema } from "../../routes/inventory/reclassifications/reclassifications.schema";
import { receiptInstructionItemInputSchema } from "../../routes/inventory/receipt-instructions/receipt-instructions.schema";
import { shipmentInstructionItemInputSchema } from "../../routes/inventory/shipment-instructions/shipment-instructions.schema";
import { createAuditSchema } from "../../routes/inventory/audits/audits.schema";
import { ItemReorderSettingPayloadSchema } from "../../routes/master/item-reorder-settings/item-reorder-settings.schema";
import { RegisterProductPriceSchema } from "../../routes/master/product-prices/product-price.schema";
import { RegisterItemStructureBodySchema } from "../../routes/master/item-structures/item-structures.schema";

// TSK-015: 数量を受け付ける API の入力の定義が、小数4桁以上を止め、3桁までは止めないこと。
// 他の項目の確認は関係しないため、「小数の桁の文言が出るかどうか」だけを見る
type AnySchema = v.GenericSchema;
const hasDecimalsIssue = (schema: AnySchema, input: unknown) => {
  const result = v.safeParse(schema, input);
  return !result.success && result.issues.some((issue) => issue.message === QUANTITY_DECIMALS_MESSAGE);
};

const CASES: [string, AnySchema, (q: unknown) => unknown][] = [
  ["見積の明細", QuoteItemSchema, (q) => ({ itemId: "I", quantity: q })],
  ["受注の明細", SalesOrderItemSchema, (q) => ({ itemId: "I", quantity: q })],
  ["受注の見積からの選択", SalesOrderPayloadSchema, (q) => ({ quoteItemSelections: [{ quoteItemId: "Q", quantity: q }] })],
  ["売上の明細", SalesInvoiceItemSchema, (q) => ({ itemId: "I", quantity: q })],
  ["請求の手入力の明細", ManualBillingItemSchema, (q) => ({ quantity: q })],
  ["購買申請の明細", PurchaseRequisitionItemSchema, (q) => ({ itemId: "I", quantity: q })],
  ["発注の明細", PurchaseOrderItemSchema, (q) => ({ itemId: "I", quantity: q })],
  ["発注の購買申請からの選択", PurchaseOrderPayloadSchema, (q) => ({ requisitionItemSelections: [{ requisitionItemId: "R", quantity: q }] })],
  ["発注の直送完了", DirectShipmentCompletionSchema, (q) => ({ items: [{ orderItemId: "O", quantity: q }] })],
  ["仕入の明細", PurchaseRecognitionItemSchema, (q) => ({ itemId: "I", quantity: q })],
  ["倉庫間移動の登録", CreateStockTransferSchema, (q) => ({ items: [{ quantity: q }] })],
  ["倉庫間移動の受け入れ", ReceiveStockTransferSchema, (q) => ({ items: [{ quantity: q }] })],
  ["入庫の明細", receiptItemInputSchema, (q) => ({ quantity: q })],
  ["出庫の明細", shipmentItemInputSchema, (q) => ({ quantity: q })],
  ["一時保管の受入", ReceiveTemporaryHoldingSchema, (q) => ({ quantity: q })],
  ["一時保管の払出", ReleaseTemporaryHoldingSchema, (q) => ({ quantity: q })],
  ["一時保管の数量の調整", AdjustTemporaryHoldingSchema, (q) => ({ quantity: q })],
  ["返品", createReturnSchema, (q) => ({ quantity: q })],
  ["廃棄", createDisposalSchema, (q) => ({ quantity: q })],
  ["振替", createReclassificationSchema, (q) => ({ quantity: q })],
  ["入荷指示の明細", receiptInstructionItemInputSchema, (q) => ({ instructedQuantity: q })],
  ["出荷指示の明細", shipmentInstructionItemInputSchema, (q) => ({ instructedQuantity: q })],
  ["棚卸の実棚数量", createAuditSchema, (q) => ({ countedQuantity: q })],
  ["発注点", ItemReorderSettingPayloadSchema, (q) => ({ reorderPoint: q })],
  ["安全在庫", ItemReorderSettingPayloadSchema, (q) => ({ safetyStock: q })],
  ["単価の最小数量", RegisterProductPriceSchema, (q) => ({ minQuantity: q })],
  ["品目構成の必要数", RegisterItemStructureBodySchema, (q) => ({ quantityRequired: q })],
];

describe("TSK-015: 数量の入力は小数3桁まで", () => {
  it.each(CASES)("%s: 小数4桁以上は止める", (_name, schema, build) => {
    expect(hasDecimalsIssue(schema, build(1.2345))).toBe(true);
  });

  it.each(CASES)("%s: 小数3桁までは止めない", (_name, schema, build) => {
    expect(hasDecimalsIssue(schema, build(1.234))).toBe(false);
  });

  it("文字列でも受け付ける明細(見積など)は、文字列の小数4桁以上も止める", () => {
    expect(hasDecimalsIssue(QuoteItemSchema, { itemId: "I", quantity: "1.2345" })).toBe(true);
    expect(hasDecimalsIssue(QuoteItemSchema, { itemId: "I", quantity: "1.234" })).toBe(false);
  });
});
