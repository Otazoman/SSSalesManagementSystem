import { BarChart, type BarChartDatum } from "./charts/BarChart";
import type { ChartTheme } from "./charts/chart-palette";
import { AnalyticsResultTable } from "./AnalyticsResultTable";
import { ItemCategoryGroupNote } from "./ItemCategoryGroupNote";
import type { AnalyticsColumn } from "./analytics-columns";
import { useChartVisibility } from "./use-chart-visibility";
import type { AnalyticsResponseShape } from "./use-analytics-search";

/** グラフに出す分類の上限(月別以外で、これを超えたら純額の大きい順の上位だけを描く) */
export const ANALYTICS_CHART_TOP_N = 20;

type ResultRow<A> = A & { key: string | null; name: string };

export interface AnalyticsResultSectionProps<A> {
  result: Omit<AnalyticsResponseShape, "rows" | "totals"> & { rows: Array<ResultRow<A>>; totals: A };
  groupLabel: string;
  columns: AnalyticsColumn<A>[];
  chart: {
    valueLabel: string;
    compareLabel: string;
    value: (row: A) => number;
    previous: (row: A) => number | null;
  };
  /** 結果の下の補足(集計の基準の説明) */
  note: string;
  emptyMessage: string;
  /** 棒の色(画面ごと)。省略時は既定の色 */
  theme?: ChartTheme;
}

/** 分析の結果の表示(期間の見出し・棒グラフ・表・補足)。0 件の時は案内だけを出す */
export function AnalyticsResultSection<A>({
  result,
  groupLabel,
  columns,
  chart,
  note,
  emptyMessage,
  theme,
}: AnalyticsResultSectionProps<A>) {
  const { showChart } = useChartVisibility();
  const isTopOnly = result.groupBy !== "month" && result.rows.length > ANALYTICS_CHART_TOP_N;
  const rows = isTopOnly
    ? [...result.rows].sort((a, b) => chart.value(b) - chart.value(a)).slice(0, ANALYTICS_CHART_TOP_N)
    : result.rows;
  const data: BarChartDatum[] = rows.map((row) => ({
    label: row.name,
    value: chart.value(row),
    compareValue: result.compare ? chart.previous(row) : undefined,
  }));

  return (
    <section className="space-y-3">
      <p className="text-xs font-bold text-slate-800">
        {result.from} 〜 {result.to}(集計の単位: {groupLabel})
        {result.compare && result.previousFrom && result.previousTo
          ? ` / 前年: ${result.previousFrom} 〜 ${result.previousTo}`
          : ""}
      </p>
      {result.rows.length === 0 ? (
        <p className="rounded-lg border border-slate-200 bg-white p-6 text-center text-sm text-slate-700">
          {emptyMessage}
        </p>
      ) : (
        <>
          {showChart && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-4">
              <BarChart
                data={data}
                valueLabel={chart.valueLabel}
                compareLabel={result.compare ? chart.compareLabel : undefined}
                ariaLabel={`${groupLabel}の${chart.valueLabel}の棒グラフ${result.compare ? "(前年と比較)" : ""}`}
                theme={theme}
              />
              {isTopOnly && (
                <p className="text-xs text-slate-700">
                  グラフは{chart.valueLabel}の大きい順の上位 {ANALYTICS_CHART_TOP_N} 件を表示しています(全 {result.rows.length} 件。表は全件)。
                </p>
              )}
            </div>
          )}
          <AnalyticsResultTable columns={columns} rows={result.rows} totals={result.totals} />
        </>
      )}
      <ItemCategoryGroupNote groupBy={result.groupBy} />
      <p className="text-xs text-slate-700">{note}</p>
    </section>
  );
}
