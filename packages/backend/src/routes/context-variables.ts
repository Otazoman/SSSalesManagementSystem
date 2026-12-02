// Hono の c.get / c.set のキーと型を、全体で1回だけ宣言する(ルーターごとの Variables の代わり)。
// 型だけの定義で、実行時の処理(c.set / c.get)は変わらない。
// 配置: 機能のサービスを参照するため routes/ に置く(platform/ は機能に依存しない。docs/architecture/backend.md 3-4)。
// src/index.ts から型だけ読み込み、プログラムに必ず含める。
import type { PurchaseRecognitionService } from "./purchase/recognitions/purchase-recognition.service";
import type { PurchaseRequisitionService } from "./purchase/requisitions/purchase-requisition.service";
import type { PurchaseOrderService } from "./purchase/orders/purchase-order.service";
import type { PaymentService } from "./purchase/payment/payment.service";
import type { QuoteService } from "./sales/quotes/quote.service";
import type { SalesInvoiceService } from "./sales/invoices/sales-invoice.service";
import type { BillingService } from "./sales/billing/billing.service";
import type { SalesOrderService } from "./sales/orders/sales-order.service";

declare module "hono" {
  interface ContextVariableMap {
    purchaseRecognitionService: PurchaseRecognitionService;
    purchaseRequisitionService: PurchaseRequisitionService;
    purchaseOrderService: PurchaseOrderService;
    paymentService: PaymentService;
    quoteService: QuoteService;
    salesInvoiceService: SalesInvoiceService;
    billingService: BillingService;
    salesOrderService: SalesOrderService;
  }
}
