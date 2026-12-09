import { accountsRouter } from "./accounts/index";
import { businessLocationsRouter } from "./business-locations/index";
import { itemStructuresRouter } from "./item-structures/index";
import { itemReorderSettingsRouter } from "./item-reorder-settings/index";
import { locationsRouter } from "./locations/index";
import { partnerContactsRouter } from "./partner-contacts/index";
import { partnerDeliveryDestinationsRouter } from "./partner-delivery-destinations/index";
import { partnersRouter } from "./partners/index";
import { productPricesRouter } from "./product-prices/index";
import { productsRouter } from "./products/index";
import { projectsRouter } from "./projects/index";
import { unitsRouter } from "./units/index";
import { warehousesRouter } from "./warehouses/index";
import { warehouseContactsRouter } from "./warehouse-contacts/index";
import { describeScreenPermissionMap, type ScreenPermissionRouterSpec } from "../../../test/support/screen-permission-map";

// TSK-008 段階5: マスタの書き込みの API が、対応表(docs/architecture/backend.md の「業務 API の権限」)どおりの画面の権限を確かめていることを固定する

/** 添付ファイルのアップロード(/upload)は、新規(登録の権限)と編集(更新の権限)の両方のフォームから使うため、どちらかの権限で可 */
const UPLOAD_ANY_OF = (resource: string) => [`${resource}:create`, `${resource}:update`];

const ROUTERS: ScreenPermissionRouterSpec[] = [
  {
    name: "/api/accounts",
    router: accountsRouter,
    resource: "master_accounts",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/ACC-X", "update"],
      ["POST", "/ACC-X/suspend", "delete"],
      ["DELETE", "/ACC-X", "delete"],
      ["POST", "/bulk-register", "create"],
    ],
  },
  {
    name: "/api/business-locations",
    router: businessLocationsRouter,
    resource: "master_business_locations",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/BL-X", "update"],
      ["POST", "/BL-X/suspend", "delete"],
      ["DELETE", "/BL-X", "delete"],
      ["POST", "/bulk-register", "create"],
    ],
  },
  {
    name: "/api/item-structures",
    router: itemStructuresRouter,
    resource: "master_structures",
    routes: [
      ["POST", "/register", "create"],
      ["DELETE", "/IS-X", "delete"],
      ["POST", "/IS-X/suspend", "delete"],
      ["POST", "/bulk-register", "create"],
    ],
  },
  {
    name: "/api/item-reorder-settings",
    router: itemReorderSettingsRouter,
    resource: "master_item_reorder_settings",
    routes: [
      ["POST", "/bulk-register", "create"],
      ["POST", "/register", "create"],
      ["PUT", "/IR-X", "update"],
      ["DELETE", "/IR-X", "delete"],
    ],
  },
  {
    name: "/api/locations",
    router: locationsRouter,
    resource: "master_locations",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/LOC-X", "update"],
      ["POST", "/LOC-X/suspend", "delete"],
      ["DELETE", "/LOC-X", "delete"],
      ["POST", "/bulk-register", "create"],
    ],
  },
  {
    name: "/api/partner-contacts",
    router: partnerContactsRouter,
    resource: "master_contacts",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/PC-X", "update"],
      ["POST", "/PC-X/suspend", "delete"],
      ["DELETE", "/PC-X", "delete"],
      ["POST", "/bulk-register", "create"],
    ],
  },
  {
    name: "/api/partner-delivery-destinations",
    router: partnerDeliveryDestinationsRouter,
    resource: "master_partners",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/DD-X", "update"],
      ["POST", "/DD-X/suspend", "delete"],
      ["DELETE", "/DD-X", "delete"],
    ],
  },
  {
    name: "/api/partners",
    router: partnersRouter,
    resource: "master_partners",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/P-X", "update"],
      ["POST", "/P-X/suspend", "delete"],
      ["DELETE", "/P-X/purge", "delete"],
      ["POST", "/bulk-register", "create"],
      ["POST", "/upload", "create", UPLOAD_ANY_OF("master_partners")],
    ],
  },
  {
    name: "/api/product-prices",
    router: productPricesRouter,
    resource: "master_prices",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/PP-X", "update"],
      ["DELETE", "/PP-X", "delete"],
      ["POST", "/PP-X/suspend", "delete"],
      ["POST", "/bulk-register", "create"],
    ],
  },
  {
    name: "/api/products",
    router: productsRouter,
    resource: "master_products",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/IT-X", "update"],
      ["POST", "/IT-X/suspend", "delete"],
      ["DELETE", "/IT-X", "delete"],
      ["POST", "/bulk-register", "create"],
      ["POST", "/upload", "create", UPLOAD_ANY_OF("master_products")],
    ],
  },
  {
    name: "/api/projects",
    router: projectsRouter,
    resource: "master_projects",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/PJ-X", "update"],
      ["POST", "/PJ-X/suspend", "delete"],
      ["DELETE", "/PJ-X", "delete"],
      ["POST", "/bulk-register", "create"],
    ],
  },
  {
    name: "/api/units",
    router: unitsRouter,
    resource: "master_units",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/U-X", "update"],
      ["POST", "/U-X/suspend", "delete"],
      ["DELETE", "/U-X", "delete"],
      ["POST", "/bulk-register", "create"],
    ],
  },
  {
    name: "/api/warehouses",
    router: warehousesRouter,
    resource: "master_warehouses",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/WH-X", "update"],
      ["POST", "/WH-X/suspend", "delete"],
      ["DELETE", "/WH-X", "delete"],
      ["POST", "/bulk-register", "create"],
      ["POST", "/upload", "create", UPLOAD_ANY_OF("master_warehouses")],
    ],
  },
  {
    name: "/api/warehouse-contacts",
    router: warehouseContactsRouter,
    resource: "master_warehouses",
    routes: [
      ["POST", "/register", "create"],
      ["PUT", "/WC-X", "update"],
      ["POST", "/WC-X/suspend", "delete"],
      ["DELETE", "/WC-X", "delete"],
    ],
  },
];

describeScreenPermissionMap("TSK-008 段階5: マスタの書き込みの API の画面の権限", ROUTERS);
