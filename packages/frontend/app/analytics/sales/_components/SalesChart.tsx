"use client";

import { SALES_GROUP_BY_LABELS, type SalesAnalyticsResponse } from "shared/analytics/sales";
import { BarChart, type BarChartDatum } from "../../_shared/charts/BarChart";
import type { ChartTheme } from "../../_shared/charts/chart-palette";

/** 月別以外で、この件数を超えたら純売上の大きい順に上位だけを描く */
export const SALES_CHART_TOP_N = 20;

interface SalesChartProps {
  result: SalesAnalyticsResponse;
  /** 棒の色(画面ごと。省略時は既定の色) */
  theme?: ChartTheme;
}

/** 集計結果の純売上の棒グラフ(比較する時は前年の純売上を第2系列にする) */
export function SalesChart({ result, theme }: SalesChartProps) {
  const isTopOnly = result.groupBy !== "month" && result.rows.length > SALES_CHART_TOP_N;
  const rows = isTopOnly
    ? [...result.rows].sort((a, b) => b.netSales - a.netSales).slice(0, SALES_CHART_TOP_N)
    : result.rows;
  const data: BarChartDatum[] = rows.map((row) => ({
    label: row.name,
    value: row.netSales,
    compareValue: result.compare ? row.previousNetSales : undefined,
  }));
  const groupLabel = SALES_GROUP_BY_LABELS[result.groupBy];

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-4">
      <BarChart
        data={data}
        valueLabel="純売上"
        compareLabel={result.compare ? "前年の純売上" : undefined}
        ariaLabel={`${groupLabel}の純売上の棒グラフ${result.compare ? "(前年と比較)" : ""}`}
        theme={theme}
      />
      {isTopOnly && (
        <p className="text-xs text-slate-700">
          グラフは純売上の大きい順の上位 {SALES_CHART_TOP_N} 件を表示しています(全 {result.rows.length} 件。表は全件)。
        </p>
      )}
    </div>
  );
}
