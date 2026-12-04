import { receiptInstructionsRouter } from "./receipt-instructions/index";
import { shipmentInstructionsRouter } from "./shipment-instructions/index";
import { stockReceiptsRouter } from "./receipts/index";
import { stockShipmentsRouter } from "./shipments/index";
import { stockAuditsRouter } from "./audits/index";
import { stockDisposalsRouter } from "./disposals/index";
import { stockReturnsRouter } from "./returns/index";
import { stockReclassificationsRouter } from "./reclassifications/index";
import { temporaryHoldingsRouter } from "./temporary-holdings/index";
import { stockTransfersRouter } from "./transfers/index";
import { describeScreenPermissionMap, type ScreenPermissionRouterSpec } from "../../../test/support/screen-permission-map";

// TSK-008 段階4: 在庫の書き込みの API が、対応表(docs/architecture/backend.md の「業務 API の権限」)どおりの画面の権限を確かめていることを固定する

/** 在庫の照会のタブ(出荷・入荷・在庫棚卸の3画面)からの振替・返品・廃棄の登録は、3画面のどれかの登録の権限で可 */
const FROM_STOCK_INQUIRY = ["inventory_shipping:create", "inventory_receiving:create", "inventory_audit:create"];

const ROUTERS: ScreenPermissionRouterSpec[] = [
  {
    name: "/api/receipt-instructions",
    router: receiptInstructionsRouter,
    resource: "inventory_receiving",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/RI-X", "update"],
      ["POST", "/RI-X/cancel", "update"],
      ["POST", "/RI-X/send-email", "update"],
      ["POST", "/bulk-send-email", "update"],
    ],
  },
  {
    name: "/api/shipment-instructions",
    router: shipmentInstructionsRouter,
    resource: "inventory_shipping",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/SHI-X", "update"],
      ["POST", "/SHI-X/cancel", "update"],
      ["POST", "/SHI-X/send-email", "update"],
      ["POST", "/bulk-send-email", "update"],
    ],
  },
  {
    name: "/api/stock-receipts",
    router: stockReceiptsRouter,
    resource: "inventory_receiving",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/SR-X", "update"],
      ["POST", "/bulk-send-email", "update"],
      ["POST", "/SR-X/send-email", "update"],
    ],
  },
  {
    name: "/api/stock-shipments",
    router: stockShipmentsRouter,
    resource: "inventory_shipping",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/SS-X", "update"],
      ["POST", "/bulk-send-email", "update"],
      ["POST", "/SS-X/send-email", "update"],
    ],
  },
  {
    name: "/api/stock-audits",
    router: stockAuditsRouter,
    resource: "inventory_audit",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/SA-X", "update"],
    ],
  },
  {
    name: "/api/stock-disposals",
    router: stockDisposalsRouter,
    resource: "inventory_audit",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create", FROM_STOCK_INQUIRY],
      ["PUT", "/SD-X", "update"],
    ],
  },
  {
    name: "/api/stock-returns",
    router: stockReturnsRouter,
    resource: "inventory_audit",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create", FROM_STOCK_INQUIRY],
      ["PUT", "/RT-X", "update"],
    ],
  },
  {
    name: "/api/stock-reclassifications",
    router: stockReclassificationsRouter,
    resource: "inventory_audit",
    routes: [
      ["POST", "/register", "create", FROM_STOCK_INQUIRY],
      ["PUT", "/RC-X", "update"],
    ],
  },
  {
    name: "/api/temporary-holdings",
    router: temporaryHoldingsRouter,
    resource: "inventory_audit",
    routes: [
      ["POST", "/receive", "create"],
      ["POST", "/TH-X/release", "update"],
      ["POST", "/TH-X/adjust", "update"],
      ["POST", "/TH-X/move-to-stock", "update"],
      ["DELETE", "/TH-X", "delete"],
    ],
  },
  {
    name: "/api/stock-transfers(登録)",
    router: stockTransfersRouter,
    resource: "inventory_shipping",
    routes: [["POST", "/register", "create"]],
  },
  {
    name: "/api/stock-transfers(受け入れ・完了)",
    router: stockTransfersRouter,
    resource: "inventory_receiving",
    routes: [
      ["POST", "/TR-X/receive", "update"],
      ["POST", "/TR-X/close", "update"],
    ],
  },
];

describeScreenPermissionMap("TSK-008 段階4: 在庫の書き込みの API の画面の権限", ROUTERS);
