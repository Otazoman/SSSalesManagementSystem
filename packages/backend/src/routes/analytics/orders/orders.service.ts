import type { AppDb } from "../../../platform/db/create-db";
import type { OrdersAnalyticsQuery, OrdersAnalyticsResponse, OrdersAnalyticsRow } from "shared/analytics/orders";
import { OrdersAnalyticsRepository, type OrdersAggregateRow, type OrdersPeriod } from "./orders.repository";
import {
  changeRateOf,
  pairWithPreviousRows,
  previousPeriodOf,
  resolveGroupName,
  sortGroupRows,
} from "../common/grouped-rows";

/**
 * 受注の分析。期間の受注を条件と集計の単位で集計し、比較する時は前年の同じ期間の金額を同じキーで付ける。
 * 前年だけに出てくるキーの行(今年は受注が無い取引先など)も、今年の値は 0 として載せる。
 */
export async function getOrdersAnalytics(db: AppDb, query: OrdersAnalyticsQuery): Promise<OrdersAnalyticsResponse> {
  const repo = new OrdersAnalyticsRepository(db);
  const groupBy = query.groupBy;
  const compare = query.compare === "true";
  const filters = { partnerId: query.partnerId, itemId: query.itemId };
  const period: OrdersPeriod = { from: query.from, to: query.to };
  const previousPeriod = compare ? previousPeriodOf(query.from, query.to) : null;

  const [current, previous, totalCount] = await Promise.all([
    repo.aggregate(period, filters, groupBy),
    previousPeriod ? repo.aggregate(previousPeriod, filters, groupBy) : Promise.resolve<OrdersAggregateRow[]>([]),
    repo.countDocuments(period, filters),
  ]);

  const paired = pairWithPreviousRows(groupBy, current, previous, (row) => row.amount);
  const rows: OrdersAnalyticsRow[] = paired.map((p) => {
    const amount = Math.round(p.current?.amount ?? 0);
    const previousAmount = compare ? Math.round(p.previous ?? 0) : null;
    return {
      key: p.key,
      name: resolveGroupName(groupBy, p.key, p.label),
      amount,
      quantity: p.current?.quantity ?? 0,
      count: p.current?.count ?? 0,
      previousAmount,
      changeRate: changeRateOf(amount, previousAmount),
    };
  });
  sortGroupRows(groupBy, rows, (row) => row.amount);

  const amountTotal = current.reduce((sum, row) => sum + row.amount, 0);
  const quantityTotal = current.reduce((sum, row) => sum + row.quantity, 0);
  const previousTotal = previousPeriod ? Math.round(previous.reduce((sum, row) => sum + row.amount, 0)) : null;
  const totalRoundedAmount = Math.round(amountTotal);

  return {
    groupBy,
    from: query.from,
    to: query.to,
    compare,
    previousFrom: previousPeriod?.from ?? null,
    previousTo: previousPeriod?.to ?? null,
    rows,
    totals: {
      amount: totalRoundedAmount,
      quantity: quantityTotal,
      count: totalCount,
      previousAmount: previousTotal,
      changeRate: changeRateOf(totalRoundedAmount, previousTotal),
    },
  };
}
