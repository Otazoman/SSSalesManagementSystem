import { formatJstDate, todayJst } from "shared/date/jst-date";
import type {
  AnalyticsAbcResponse,
  AnalyticsBacklogRow,
  AnalyticsPurchaseBacklogRow,
  AnalyticsStockResponse,
  AnalyticsAbcRow,
} from "shared/analytics/inventory";
import type { AppDb } from "../../../platform/db/create-db";
import { BadRequestError } from "../../../platform/http/http-error";
import {
  findBacklogRows,
  findLatestClosedMonth,
  findStockRows,
  type StockCostFilter,
} from "./inventory.repository";
import { findAbcRows, findAbcUnassigned, type AbcRawRow } from "./inventory-abc.repository";
import { findPurchaseBacklogRows } from "./inventory-purchase.repository";
import type {
  AnalyticsAbcQuery,
  AnalyticsBacklogQuery,
  AnalyticsPurchaseBacklogQuery,
  AnalyticsStockQuery,
} from "./inventory.schema";

const DAY_SEC = 86400;

// 日本時間の日付(YYYY-MM-DD)の0時の秒(日本は夏時間が無いため、+9時間の固定で足りる)
function jstDayStartSec(ymd: string): number {
  return Math.floor(Date.parse(`${ymd}T00:00:00+09:00`) / 1000);
}

// 2つの日付(YYYY-MM-DD)の日数の差(a − b)
function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / (DAY_SEC * 1000));
}

function secToIso(sec: number): string {
  return new Date(sec * 1000).toISOString();
}

// 受注残(承認済み受注の明細のうち、まだ出荷していないもの)
export async function getBacklog(db: AppDb, query: AnalyticsBacklogQuery): Promise<AnalyticsBacklogRow[]> {
  if (query.orderDateFrom && query.orderDateTo && query.orderDateFrom > query.orderDateTo) {
    throw new BadRequestError("受注日の終わりは始めより後にしてください");
  }
  const rows = await findBacklogRows(db, {
    partnerId: query.partnerId || undefined,
    itemId: query.itemId || undefined,
    orderDateFromSec: query.orderDateFrom ? jstDayStartSec(query.orderDateFrom) : undefined,
    // 終わりの日は含むので、翌日の0時より前までにする
    orderDateToSec: query.orderDateTo ? jstDayStartSec(query.orderDateTo) + DAY_SEC : undefined,
  });
  return rows.map((r) => ({
    salesOrderId: r.sales_order_id,
    orderDate: secToIso(r.order_date),
    partnerId: r.partner_id,
    partnerName: r.partner_name,
    salesOrderItemId: r.sales_order_item_id,
    itemId: r.item_id,
    itemName: r.item_name,
    quantity: r.quantity,
    shippedQuantity: r.shipped_quantity,
    remainingQuantity: r.remaining_quantity,
    reservedQuantity: r.reserved_quantity,
    deliveryDate: r.delivery_date,
  }));
}

// 発注残(承認済み発注の明細のうち、まだ入荷していないもの)。納期超過は日本時間の今日より前の納期
export async function getPurchaseBacklog(
  db: AppDb,
  query: AnalyticsPurchaseBacklogQuery,
): Promise<AnalyticsPurchaseBacklogRow[]> {
  if (query.orderDateFrom && query.orderDateTo && query.orderDateFrom > query.orderDateTo) {
    throw new BadRequestError("発注日の終わりは始めより後にしてください");
  }
  const today = todayJst();
  const rows = await findPurchaseBacklogRows(db, {
    partnerId: query.partnerId || undefined,
    itemId: query.itemId || undefined,
    orderDateFromSec: query.orderDateFrom ? jstDayStartSec(query.orderDateFrom) : undefined,
    // 終わりの日は含むので、翌日の0時より前までにする
    orderDateToSec: query.orderDateTo ? jstDayStartSec(query.orderDateTo) + DAY_SEC : undefined,
    overdueBefore: query.overdueOnly === "true" ? today : undefined,
  });
  return rows.map((r) => ({
    purchaseOrderId: r.purchase_order_id,
    orderDate: secToIso(r.order_date),
    partnerId: r.partner_id,
    partnerName: r.partner_name,
    orderItemId: r.order_item_id,
    itemId: r.item_id,
    itemName: r.item_name,
    quantity: r.quantity,
    receivedQuantity: r.received_quantity,
    remainingQuantity: r.remaining_quantity,
    deliveryDate: r.delivery_date,
    // 納期は YYYY-MM-DD の文字列のため、文字の比較で今日より前かを見る
    overdue: r.delivery_date !== null && r.delivery_date < today,
  }));
}

// 在庫の分析(品目ごとの在庫・評価単価・在庫金額)。評価の方法の既定は最終仕入原価法
export async function getStock(db: AppDb, query: AnalyticsStockQuery): Promise<AnalyticsStockResponse> {
  const today = todayJst();
  const valuation = query.valuation ?? "lastPurchase";
  // N 日以上動いていない = 最後に動いた日 ≤ 今日 − N + 1 日の0時より前 (日数の差 ≥ N)
  const lastMovedAtOrBeforeSec =
    query.staleDays !== undefined
      ? jstDayStartSec(today) + (1 - query.staleDays) * DAY_SEC - 1
      : undefined;

  let cost: StockCostFilter;
  let period: { from: string; to: string } | null = null;
  let costMonth: string | null = null;
  let message: string | null = null;
  if (valuation === "lastPurchase") {
    // 今日(日本時間)までの仕入を使う
    cost = { method: "lastPurchase", asOfEndSec: jstDayStartSec(today) + DAY_SEC };
  } else if (valuation === "monthlyAverage") {
    // 締めた最後の月の単価を使う(締めた月が無ければ単価は全て不明)
    costMonth = await findLatestClosedMonth(db);
    cost = { method: "monthlyAverage", month: costMonth };
    if (costMonth === null) {
      message = "在庫の月次の締めがまだ無いため、評価単価は分かりません(在庫の月次の締めで月を締めてください)";
    }
  } else {
    if (!query.from || !query.to) {
      throw new BadRequestError("総平均法は期間(開始日と終了日)を指定してください");
    }
    if (query.from > query.to) {
      throw new BadRequestError("終了日は開始日より後にしてください");
    }
    // 終わりの日は含むので、翌日の0時より前までにする
    cost = {
      method: "totalAverage",
      fromSec: jstDayStartSec(query.from),
      toSec: jstDayStartSec(query.to) + DAY_SEC,
    };
    period = { from: query.from, to: query.to };
  }

  const rows = await findStockRows(db, {
    warehouseId: query.warehouseId || undefined,
    lastMovedAtOrBeforeSec,
    cost,
  });
  // 合計と単価不明の件数は全行に同じ値が入る(窓関数)。行が無い時は 0
  const first = rows[0];
  return {
    valuation,
    from: period?.from ?? null,
    to: period?.to ?? null,
    costMonth,
    message,
    rows: rows.map((r) => {
      const stockQuantity = r.stock_quantity;
      const reservedQuantity = r.reserved_quantity;
      const lastMovedAt = r.last_moved_sec === null ? null : secToIso(r.last_moved_sec);
      return {
        itemId: r.item_id,
        itemName: r.item_name,
        stockQuantity,
        reservedQuantity,
        availableQuantity: Math.round((stockQuantity - reservedQuantity) * 1000) / 1000,
        lastMovedAt,
        daysSinceLastMove:
          r.last_moved_sec === null ? null : diffDays(today, formatJstDate(new Date(r.last_moved_sec * 1000))),
        unitCost: r.unit_cost,
        stockValue: r.stock_value,
      };
    }),
    totalStockValue: first?.total_stock_value ?? 0,
    unknownCostCount: first?.unknown_cost_count ?? 0,
  };
}

// ABC分析の区分。累積比率が 70% 以内を A、90% 以内を B、それ以外・純売上が 0 以下の品目を C。
// 割り算を使わず整数の掛け算で比べる(金額は整数の円のため誤差が出ない)
function classify(cumulative: number, total: number, net: number): AnalyticsAbcRow["classification"] {
  if (net <= 0 || total <= 0) return "C";
  if (cumulative * 10 <= total * 7) return "A";
  if (cumulative * 10 <= total * 9) return "B";
  return "C";
}

// ABC分析(期間の純売上・純仕入を品目ごとに。売上の数え方は売上・粗利の分析、仕入は仕入の分析と同じ。repository 側に明記)
export async function getAbc(db: AppDb, query: AnalyticsAbcQuery): Promise<AnalyticsAbcResponse> {
  if (query.from > query.to) {
    throw new BadRequestError("終了日は開始日より後にしてください");
  }
  const basis = query.basis ?? "sales";
  const fromSec = jstDayStartSec(query.from);
  const toSec = jstDayStartSec(query.to) + DAY_SEC;
  const [rawRows, unassigned] = await Promise.all([
    findAbcRows(db, basis, fromSec, toSec),
    findAbcUnassigned(db, basis, fromSec, toSec),
  ]);
  const positiveNetTotal = rawRows.length > 0 ? rawRows[0].positive_total : 0;
  const rows: AnalyticsAbcRow[] = rawRows.map((r: AbcRawRow, index) => ({
    rank: index + 1,
    itemId: r.item_id,
    itemName: r.item_name,
    saleAmount: r.sale_amount,
    returnAmount: r.return_amount,
    discountAmount: r.discount_amount,
    correctionAmount: r.correction_amount,
    netAmount: r.net_amount,
    cumulativeShare: positiveNetTotal > 0 ? r.cumulative_amount / positiveNetTotal : 0,
    classification: classify(r.cumulative_amount, positiveNetTotal, r.net_amount),
  }));
  return {
    basis,
    from: query.from,
    to: query.to,
    rows,
    netTotal: rows.reduce((sum, r) => sum + r.netAmount, 0),
    positiveNetTotal,
    unassignedAmount: unassigned.amount,
    unassignedCount: unassigned.count,
  };
}
