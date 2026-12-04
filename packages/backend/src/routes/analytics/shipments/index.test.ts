import { analyticsShipmentsRouter } from "./index";
import { seedShipmentsFixtures } from "./shipments.test-fixtures";
import { movementsApiSuite } from "../../../../test/support/movements-analytics-suite";

// 出荷の分析(GET /api/analytics/shipments)の検査。権限・条件・確定の絞り込み・日本時間の境界・集計の単位・区分・条件・前年比較・応答の形
movementsApiSuite({
  title: "出荷の分析",
  router: analyticsShipmentsRouter,
  screen: "analytics_shipments",
  seed: seedShipmentsFixtures,
});
