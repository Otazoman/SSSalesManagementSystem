import { purchaseRequisitionsRouter } from "./requisitions/index";
import { purchaseOrdersRouter } from "./orders/index";
import { purchaseRecognitionsRouter } from "./recognitions/index";
import { paymentRouter } from "./payment/index";
import { describeScreenPermissionMap, type ScreenPermissionRouterSpec } from "../../../test/support/screen-permission-map";

// TSK-008 段階3: 購買の書き込みの API が、対応表(docs/architecture/backend.md の「業務 API の権限」)どおりの画面の権限を確かめていることを固定する

const ROUTERS: ScreenPermissionRouterSpec[] = [
  {
    name: "/api/purchase-requisitions",
    router: purchaseRequisitionsRouter,
    resource: "purchase_requisitions",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/PR-X", "update"],
      ["DELETE", "/PR-X", "delete"],
      ["POST", "/PR-X/submit-for-approval", "update"],
      ["POST", "/PR-X/request-deletion", "delete"],
    ],
  },
  {
    name: "/api/purchase-orders",
    router: purchaseOrdersRouter,
    resource: "purchase_orders",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/PO-X", "update"],
      ["PUT", "/PO-X/delivery-dates", "update"],
      ["POST", "/PO-X/direct-shipment-completion", "update"],
      ["DELETE", "/PO-X", "delete"],
      ["POST", "/PO-X/submit-for-approval", "update"],
      ["POST", "/PO-X/request-deletion", "delete"],
      ["POST", "/bulk-send-email", "update"],
      ["POST", "/PO-X/send-email", "update"],
    ],
  },
  {
    name: "/api/purchase-recognitions",
    router: purchaseRecognitionsRouter,
    resource: "purchase_receipts",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/PU-X", "update"],
      ["DELETE", "/PU-X", "delete"],
      ["POST", "/PU-X/submit-for-approval", "update"],
      ["POST", "/PU-X/request-deletion", "delete"],
    ],
  },
  {
    name: "/api/purchase-payments",
    router: paymentRouter,
    resource: "purchase_payment",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/disbursements/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["POST", "/PAY-X/submit-for-approval", "update"],
      ["POST", "/PAY-X/disbursements", "create"],
    ],
  },
];

describeScreenPermissionMap("TSK-008 段階3: 購買の書き込みの API の画面の権限", ROUTERS);
