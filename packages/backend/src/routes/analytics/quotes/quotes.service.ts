import type { AppDb } from "../../../platform/db/create-db";
import type { QuotesAnalyticsQuery, QuotesAnalyticsResponse, QuotesAnalyticsRow } from "shared/analytics/quotes";
import { QuotesAnalyticsRepository, type QuotesAggregateRow, type QuotesPeriod } from "./quotes.repository";
import {
  changeRateOf,
  pairWithPreviousRows,
  previousPeriodOf,
  resolveGroupName,
  sortGroupRows,
  totalSourceRows,
} from "../common/grouped-rows";

/**
 * 見積の分析。期間の見積(承認済み・失注)を条件と集計の単位で集計し、比較する時は前年の同じ期間の金額を同じキーで付ける。
 * 前年だけに出てくるキーの行(今年は見積が無い取引先など)も、今年の値は 0 として載せる。
 */
export async function getQuotesAnalytics(db: AppDb, query: QuotesAnalyticsQuery): Promise<QuotesAnalyticsResponse> {
  const repo = new QuotesAnalyticsRepository(db);
  const groupBy = query.groupBy;
  const compare = query.compare === "true";
  const filters = { partnerId: query.partnerId, itemId: query.itemId };
  const period: QuotesPeriod = { from: query.from, to: query.to };
  const previousPeriod = compare ? previousPeriodOf(query.from, query.to) : null;

  const [current, previous, totalCount] = await Promise.all([
    repo.aggregate(period, filters, groupBy),
    previousPeriod ? repo.aggregate(previousPeriod, filters, groupBy) : Promise.resolve<QuotesAggregateRow[]>([]),
    repo.countDocuments(period, filters),
  ]);

  // 合計は、分類ごとの行の和ではなく全体の集計から取る(品目の分類では、明細が複数の分類に数えられるため)
  const [totalCurrent, totalPrevious] = await Promise.all([
    totalSourceRows(groupBy, current, () => repo.aggregate(period, filters, "total")),
    totalSourceRows(groupBy, previous, async () => (previousPeriod ? repo.aggregate(previousPeriod, filters, "total") : [])),
  ]);

  const paired = pairWithPreviousRows(groupBy, current, previous, (row) => row.amount);
  const rows: QuotesAnalyticsRow[] = paired.map((p) => {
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

  const amountTotal = totalCurrent.reduce((sum, row) => sum + row.amount, 0);
  const quantityTotal = totalCurrent.reduce((sum, row) => sum + row.quantity, 0);
  const previousTotal = previousPeriod ? Math.round(totalPrevious.reduce((sum, row) => sum + row.amount, 0)) : null;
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
