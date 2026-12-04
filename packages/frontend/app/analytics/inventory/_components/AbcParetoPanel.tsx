"use client";

import type { AnalyticsAbcBasis, AnalyticsAbcRow } from "shared/analytics/inventory";
import { ParetoChart } from "../../_shared/charts/ParetoChart";
import { ABC_CLASS_COLORS } from "../../_shared/charts/chart-palette";
import type { ChartItem } from "../../_shared/charts/pareto";
import { ABC_LABELS } from "../_lib/abc-labels";
import { NOTE_CLASS } from "../_lib/styles";

// パレート図に個別の棒で出す品目数。これより後ろの品目は「その他」の 1 本にまとめる
export const PARETO_MAX_BARS = 30;

/** パレート図の棒(品目の区分を持つ。色は区分で決める) */
export interface AbcParetoBar extends ChartItem {
  classification: AnalyticsAbcRow["classification"];
}

// パレート図の項目(純額がプラスの品目を多い順に)。累計の比率は図の中で全体の合計から計算されるため、
// 上位だけを渡すと比率がずれる。そのため残りは「その他」の 1 本にまとめて渡す(合計は純額のプラスの合計と同じ)。
// 「その他」は C の色。並べ替えず、必ず右端に置く(残りの品目の合計が大きくても、右端のまま累計の比率は 100% になる)
export function buildParetoItems(rows: AnalyticsAbcRow[]): { items: AbcParetoBar[]; otherCount: number } {
  const positive = rows.filter((r) => r.netAmount > 0);
  const head: AbcParetoBar[] = positive
    .slice(0, PARETO_MAX_BARS)
    .map((r) => ({ label: r.itemName ?? r.itemId, value: r.netAmount, classification: r.classification }));
  const rest = positive.slice(PARETO_MAX_BARS);
  if (rest.length === 0) return { items: head, otherCount: 0 };
  const restValue = rest.reduce((sum, r) => sum + r.netAmount, 0);
  const other: AbcParetoBar = { label: `その他(${rest.length} 品目)`, value: restValue, classification: "C" };
  return { items: [...head, other], otherCount: rest.length };
}

// パレート図(純売上・純仕入の多い順の棒と累計の比率)。棒の色は A・B・C の区分ごと。純額がプラスの品目だけを描く
export function AbcParetoPanel({ rows, basis }: { rows: AnalyticsAbcRow[]; basis: AnalyticsAbcBasis }) {
  const labels = ABC_LABELS[basis];
  const { items, otherCount } = buildParetoItems(rows);
  if (items.length === 0) return null;
  return (
    <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-2">
      <p className="text-sm font-bold text-slate-800">{labels.net}のパレート図</p>
      <ParetoChart
        items={items}
        valueLabel={labels.net}
        ariaLabel={labels.paretoAria}
        preserveOrder
        barColor={(_, item) => ABC_CLASS_COLORS[item.classification]}
        barLegend={[
          { label: "A", color: ABC_CLASS_COLORS.A },
          { label: "B", color: ABC_CLASS_COLORS.B },
          { label: "C", color: ABC_CLASS_COLORS.C },
        ]}
      />
      <p className={NOTE_CLASS}>
        {otherCount > 0
          ? `上位 ${PARETO_MAX_BARS} 品目を表示しています。残り ${otherCount} 品目は「その他」にまとめています(累計の比率は全体で計算)。`
          : labels.positiveNote}
      </p>
    </div>
  );
}
