import type { AppDb } from "../../../platform/db/create-db";
import type { PurchasesAnalyticsQuery, PurchasesAnalyticsResponse, PurchasesAnalyticsRow } from "shared/analytics/purchases";
import { PurchasesAnalyticsRepository, type PurchasesAggregateRow, type PurchasesPeriod } from "./purchases.repository";
import {
  changeRateOf,
  pairWithPreviousRows,
  previousPeriodOf,
  resolveGroupName,
  sortGroupRows,
} from "../common/grouped-rows";

/**
 * 仕入の分析。期間の仕入を条件と集計の単位で集計し、比較する時は前年の同じ期間の純仕入を同じキーで付ける。
 * 前年だけに出てくるキーの行も、今年の値は 0 として載せる。
 */
export async function getPurchasesAnalytics(db: AppDb, query: PurchasesAnalyticsQuery): Promise<PurchasesAnalyticsResponse> {
  const repo = new PurchasesAnalyticsRepository(db);
  const groupBy = query.groupBy;
  const compare = query.compare === "true";
  const filters = { partnerId: query.partnerId, itemId: query.itemId };
  const period: PurchasesPeriod = { from: query.from, to: query.to };
  const previousPeriod = compare ? previousPeriodOf(query.from, query.to) : null;

  const [current, previous, totalCount] = await Promise.all([
    repo.aggregate(period, filters, groupBy),
    previousPeriod ? repo.aggregate(previousPeriod, filters, groupBy) : Promise.resolve<PurchasesAggregateRow[]>([]),
    repo.countDocuments(period, filters),
  ]);

  const paired = pairWithPreviousRows(groupBy, current, previous, (row) => row.netAmount);
  const rows: PurchasesAnalyticsRow[] = paired.map((p) => {
    const cur = p.current;
    const netAmount = Math.round(cur?.netAmount ?? 0);
    const previousNetAmount = compare ? Math.round(p.previous ?? 0) : null;
    return {
      key: p.key,
      name: resolveGroupName(groupBy, p.key, p.label),
      purchase: Math.round(cur?.purchase ?? 0),
      returns: Math.round(cur?.returns ?? 0),
      discounts: Math.round(cur?.discounts ?? 0),
      corrections: Math.round(cur?.corrections ?? 0),
      netAmount,
      netQuantity: cur?.netQuantity ?? 0,
      count: cur?.count ?? 0,
      previousNetAmount,
      changeRate: changeRateOf(netAmount, previousNetAmount),
    };
  });
  sortGroupRows(groupBy, rows, (row) => row.netAmount);

  const sum = (pick: (row: PurchasesAggregateRow) => number) => current.reduce((total, row) => total + pick(row), 0);
  const netAmountTotal = Math.round(sum((row) => row.netAmount));
  const previousTotal = previousPeriod ? Math.round(previous.reduce((total, row) => total + row.netAmount, 0)) : null;

  return {
    groupBy,
    from: query.from,
    to: query.to,
    compare,
    previousFrom: previousPeriod?.from ?? null,
    previousTo: previousPeriod?.to ?? null,
    rows,
    totals: {
      purchase: Math.round(sum((row) => row.purchase)),
      returns: Math.round(sum((row) => row.returns)),
      discounts: Math.round(sum((row) => row.discounts)),
      corrections: Math.round(sum((row) => row.corrections)),
      netAmount: netAmountTotal,
      netQuantity: sum((row) => row.netQuantity),
      count: totalCount,
      previousNetAmount: previousTotal,
      changeRate: changeRateOf(netAmountTotal, previousTotal),
    },
  };
}
