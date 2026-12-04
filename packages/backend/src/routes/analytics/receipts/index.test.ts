import { analyticsReceiptsRouter } from "./index";
import { seedReceiptsFixtures } from "./receipts.test-fixtures";
import { movementsApiSuite } from "../../../../test/support/movements-analytics-suite";

// 入荷の分析(GET /api/analytics/receipts)の検査。権限・条件・確定の絞り込み・日本時間の境界・集計の単位・区分・条件・前年比較・応答の形
movementsApiSuite({
  title: "入荷の分析",
  router: analyticsReceiptsRouter,
  screen: "analytics_receipts",
  seed: seedReceiptsFixtures,
});
