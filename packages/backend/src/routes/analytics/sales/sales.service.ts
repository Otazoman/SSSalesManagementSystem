import type { AppDb } from "../../../platform/db/create-db";
import type {
  SalesAnalyticsQuery,
  SalesAnalyticsResponse,
  SalesAnalyticsRow,
  SalesGroupBy,
} from "shared/analytics/sales";
import { SalesAnalyticsRepository, type SalesAggregateRow, type SalesPeriod } from "./sales.repository";
import { shiftYmdByYears } from "./sales-aggregation";
import { totalSourceRows } from "../common/grouped-rows";

const UNSET_DEPARTMENT_NAME = "(未設定)";
const UNSET_SALES_PERSON_NAME = "(未設定)";
const UNNAMED_ITEM_NAME = "(品目名なし)";
const UNCATEGORIZED_NAME = "未分類";

type AmountFields = Omit<SalesAnalyticsRow, "key" | "name">;

interface Sums {
  sales: number;
  returns: number;
  discounts: number;
  corrections: number;
  netSales: number;
  knownNetSales: number;
  cost: number;
  unknownSales: number;
  unknownCount: number;
}

const emptySums = (): Sums => ({
  sales: 0,
  returns: 0,
  discounts: 0,
  corrections: 0,
  netSales: 0,
  knownNetSales: 0,
  cost: 0,
  unknownSales: 0,
  unknownCount: 0,
});

function addSums(target: Sums, source: SalesAggregateRow): void {
  target.sales += source.sales;
  target.returns += source.returns;
  target.discounts += source.discounts;
  target.corrections += source.corrections;
  target.netSales += source.netSales;
  target.knownNetSales += source.knownNetSales;
  target.cost += source.cost;
  target.unknownSales += source.unknownSales;
  target.unknownCount += source.unknownCount;
}

/** 合計した値から、表示する金額の列を作る(金額は円に丸める。粗利 = 原価が分かる純売上 − 原価)。件数は行なら行の件数、合計なら伝票の全体の数 */
function toAmountFields(sums: Sums, previousNetSales: number | null, count: number): AmountFields {
  const cost = Math.round(sums.cost);
  const knownNet = Math.round(sums.knownNetSales);
  const netSales = Math.round(sums.netSales);
  return {
    sales: Math.round(sums.sales),
    returns: Math.round(sums.returns),
    discounts: Math.round(sums.discounts),
    corrections: Math.round(sums.corrections),
    netSales,
    count,
    cost,
    grossProfit: knownNet - cost,
    grossMargin: knownNet === 0 ? null : (knownNet - cost) / knownNet,
    costUnknownSales: Math.round(sums.unknownSales),
    costUnknownCount: sums.unknownCount,
    previousNetSales,
    changeRate:
      previousNetSales === null || previousNetSales === 0 ? null : (netSales - previousNetSales) / Math.abs(previousNetSales),
  };
}

/** 前年の月のキー(YYYY-MM)を、今年の期間のキーに直す(前年の 2024-04 → 今年の 2025-04) */
function previousMonthKeyToCurrent(key: string): string {
  const [y, m] = key.split("-");
  return `${Number(y) + 1}-${m}`;
}

/** 行の識別子。品目が無い明細はキーが null のため、品目名で分ける */
function identityOf(key: string | null, label: string | null): string {
  return key === null ? `\u0000${label ?? ""}` : key;
}

/** 名前は集計の SQL(JOIN)から来る。無いキーだけ既定の表示にする */
function resolveName(groupBy: SalesGroupBy, key: string | null, label: string | null): string {
  switch (groupBy) {
    case "month":
      return key ?? "";
    case "partner":
      return label ?? key ?? "(取引先なし)";
    case "item":
      if (key !== null) return label ?? key;
      return label ?? UNNAMED_ITEM_NAME;
    case "salesPerson":
      if (key === null) return UNSET_SALES_PERSON_NAME;
      return label ?? key;
    case "department":
      if (key === null) return UNSET_DEPARTMENT_NAME;
      return label ?? "(不明)";
    case "itemCategory":
      if (key === null) return UNCATEGORIZED_NAME;
      return label ?? key;
  }
}

/**
 * 売上・粗利の集計。期間の売上を条件と集計の単位で集計し、比較する時は前年の同じ期間の純売上を同じキーで付ける。
 * 前年だけに出てくるキーの行(今年は売上が無い取引先など)も、今年の値は 0 として載せる。
 */
export async function getSalesAnalytics(db: AppDb, query: SalesAnalyticsQuery): Promise<SalesAnalyticsResponse> {
  const repo = new SalesAnalyticsRepository(db);
  const groupBy = query.groupBy;
  const compare = query.compare === "true";
  const filters = { partnerId: query.partnerId, itemId: query.itemId };
  const period: SalesPeriod = { from: query.from, to: query.to };
  const previousPeriod: SalesPeriod | null = compare
    ? { from: shiftYmdByYears(query.from, -1), to: shiftYmdByYears(query.to, -1) }
    : null;

  const [current, previous, totalCount] = await Promise.all([
    repo.aggregate(period, filters, groupBy),
    previousPeriod ? repo.aggregate(previousPeriod, filters, groupBy) : Promise.resolve<SalesAggregateRow[]>([]),
    repo.countDocuments(period, filters),
  ]);

  const entries = new Map<string, { key: string | null; label: string | null; cur: SalesAggregateRow | null; prevNet: number | null }>();
  for (const row of current) {
    entries.set(identityOf(row.key, row.label), { key: row.key, label: row.label, cur: row, prevNet: null });
  }
  for (const row of previous) {
    const key = groupBy === "month" && row.key !== null ? previousMonthKeyToCurrent(row.key) : row.key;
    const id = identityOf(key, row.label);
    const entry = entries.get(id) ?? { key, label: row.label, cur: null, prevNet: null };
    entry.prevNet = row.netSales;
    entries.set(id, entry);
  }

  // 合計は、分類ごとの行の和ではなく全体の集計から取る(品目の分類では、明細が複数の分類に数えられるため)
  const [totalCurrent, totalPrevious] = await Promise.all([
    totalSourceRows(groupBy, current, () => repo.aggregate(period, filters, "total")),
    totalSourceRows(groupBy, previous, async () => (previousPeriod ? repo.aggregate(previousPeriod, filters, "total") : [])),
  ]);

  const totalsSums = emptySums();
  for (const row of totalCurrent) addSums(totalsSums, row);
  const previousTotal = previousPeriod ? totalPrevious.reduce((sum, row) => sum + row.netSales, 0) : null;

  const rows: SalesAnalyticsRow[] = [...entries.values()].map((entry) => {
    const sums = emptySums();
    if (entry.cur) addSums(sums, entry.cur);
    return {
      key: entry.key,
      name: resolveName(groupBy, entry.key, entry.label),
      ...toAmountFields(sums, compare ? (entry.prevNet ?? 0) : null, entry.cur?.count ?? 0),
    };
  });
  // 月別は時系列、それ以外は純売上の多い順
  rows.sort((a, b) => {
    if (groupBy === "month") return (a.key ?? "").localeCompare(b.key ?? "");
    return b.netSales - a.netSales || a.name.localeCompare(b.name, "ja");
  });

  return {
    groupBy,
    from: query.from,
    to: query.to,
    compare,
    previousFrom: previousPeriod?.from ?? null,
    previousTo: previousPeriod?.to ?? null,
    rows,
    // 件数は伝票の全体の数から取る(行の件数の和にすると、1つの伝票が複数の行に入る時に二重に数えるため)
    totals: toAmountFields(totalsSums, previousTotal, totalCount),
  };
}
