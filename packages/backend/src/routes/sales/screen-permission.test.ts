import { quotesRouter } from "./quotes/index";
import { salesOrdersRouter } from "./orders/index";
import { salesInvoicesRouter } from "./invoices/index";
import { billingRouter } from "./billing/index";
import { cashReceiptsRouter } from "./cash-receipts/index";
import { dealsRouter } from "./deals/index";
import { describeScreenPermissionMap, type ScreenPermissionRouterSpec } from "../../../test/support/screen-permission-map";

// TSK-008 段階2: 販売の書き込みの API が、対応表(docs/architecture/backend.md の「業務 API の権限」)どおりの画面の権限を確かめていることを固定する

const ROUTERS: ScreenPermissionRouterSpec[] = [
  {
    name: "/api/quotes",
    router: quotesRouter,
    resource: "sales_quotes",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/QT-X", "update"],
      ["DELETE", "/QT-X", "delete"],
      ["POST", "/QT-X/submit-for-approval", "update"],
      ["POST", "/QT-X/request-deletion", "delete"],
      ["POST", "/bulk-send-email", "update"],
      ["POST", "/QT-X/send-email", "update"],
      ["POST", "/QT-X/mark-lost", "update"],
      ["POST", "/QT-X/cancel-lost", "update"],
    ],
  },
  {
    name: "/api/sales-orders",
    router: salesOrdersRouter,
    resource: "sales_orders",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/SO-X", "update"],
      ["DELETE", "/SO-X", "delete"],
      ["POST", "/SO-X/submit-for-approval", "update"],
      ["POST", "/SO-X/submit-update", "update"],
      ["POST", "/SO-X/retry-backorder", "update"],
      ["POST", "/SO-X/request-deletion", "delete"],
      ["POST", "/bulk-send-email", "update"],
      ["POST", "/bulk-shipment-execute", "update"],
      ["POST", "/SO-X/send-email", "update"],
    ],
  },
  {
    name: "/api/sales-invoices",
    router: salesInvoicesRouter,
    resource: "sales_invoices",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/SI-X", "update"],
      ["DELETE", "/SI-X", "delete"],
      ["POST", "/SI-X/submit-for-approval", "update"],
      ["POST", "/SI-X/request-deletion", "delete"],
      ["POST", "/bulk-send-email", "update"],
      ["POST", "/SI-X/send-email", "update"],
    ],
  },
  {
    name: "/api/sales-billing",
    router: billingRouter,
    resource: "sales_billing",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/payment-receipts/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["DELETE", "/BL-X", "delete"],
      ["POST", "/BL-X/submit-for-approval", "update"],
      ["POST", "/BL-X/payment-receipts", "create"],
      ["POST", "/BL-X/send-email", "update"],
      ["POST", "/bulk-send-email", "update"],
    ],
  },
  {
    name: "/api/sales-cash-receipts",
    router: cashReceiptsRouter,
    resource: "sales_billing",
    routes: [
      ["POST", "/register", "create"],
      ["POST", "/CR-X/link", "update"],
      ["DELETE", "/CR-X", "delete"],
    ],
  },
  {
    name: "/api/sales-deals",
    router: dealsRouter,
    resource: "sales_deals",
    routes: [
      ["POST", "/prospect-contacts", "update"],
      ["PUT", "/prospect-contacts/PC-X", "update"],
      ["DELETE", "/prospect-contacts/PC-X", "delete"],
      ["POST", "/groups", "create"],
      ["PUT", "/groups/GR-X", "update"],
      ["DELETE", "/groups/GR-X", "delete"],
      ["POST", "/register", "create"],
      ["POST", "/bulk-register", "create"],
      ["PUT", "/DL-X", "update"],
      ["DELETE", "/DL-X", "delete"],
      ["PUT", "/DL-X/tasks/T-X/done", "update"],
      ["POST", "/DL-X/attachments", "update"],
      ["DELETE", "/DL-X/attachments/A-X", "update"],
    ],
  },
];

describeScreenPermissionMap("TSK-008 段階2: 販売の書き込みの API の画面の権限", ROUTERS);
