"use client";

import type { SalesAnalyticsResponse, SalesAnalyticsRow } from "shared/analytics/sales";
import { TableScroll } from "../../../_shared/ui/TableScroll";

export function formatYen(value: number): string {
  return value.toLocaleString("ja-JP");
}

/** 比率(0〜1)を % で表す。null は「-」 */
export function formatPercent(ratio: number | null, signed = false): string {
  if (ratio === null) return "-";
  const text = (ratio * 100).toFixed(1);
  return signed && ratio > 0 ? `+${text}%` : `${text}%`;
}

interface SalesResultTableProps {
  result: SalesAnalyticsResponse;
}

const NUM = "px-2 py-2 text-right tabular-nums whitespace-nowrap";
const HEAD = "px-2 py-2 text-right whitespace-nowrap font-bold text-slate-800";

/** 集計結果の表。純売上の構成比は、合計の純売上に対する割合を細い棒で示す(棒は CSS の幅で描く) */
export function SalesResultTable({ result }: SalesResultTableProps) {
  const { totals, compare } = result;
  // 構成比は実際の割合(純売上がマイナスの行は負の割合)。棒の幅だけ 0〜100% に収める
  const shareOf = (row: SalesAnalyticsRow) => (totals.netSales > 0 ? row.netSales / totals.netSales : null);

  return (
    <TableScroll minWidth={1040}>
      <table className="w-full border-collapse text-xs text-slate-900">
        <thead className="bg-slate-100">
          <tr className="border-b border-slate-200">
            <th className="px-2 py-2 text-left font-bold text-slate-800">名称</th>
            <th className={HEAD}>売上</th>
            <th className={HEAD}>返品</th>
            <th className={HEAD}>値引</th>
            <th className={HEAD}>訂正</th>
            <th className={HEAD}>純売上</th>
            <th className={HEAD}>件数</th>
            <th className="px-2 py-2 text-left font-bold text-slate-800">構成比</th>
            <th className={HEAD}>原価</th>
            <th className={HEAD}>粗利</th>
            <th className={HEAD}>粗利率</th>
            <th className={HEAD}>原価不明の売上</th>
            <th className={HEAD}>原価不明の件数</th>
            {compare && <th className={HEAD}>前年の純売上</th>}
            {compare && <th className={HEAD}>増減率</th>}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, index) => {
            const share = shareOf(row);
            return (
              <tr key={`${row.key ?? "none"}-${row.name}-${index}`} className="border-b border-slate-100">
                <td className="px-2 py-2 font-semibold text-slate-900">{row.name}</td>
                <td className={NUM}>{formatYen(row.sales)}</td>
                <td className={NUM}>{formatYen(row.returns)}</td>
                <td className={NUM}>{formatYen(row.discounts)}</td>
                <td className={NUM}>{formatYen(row.corrections)}</td>
                <td className={`${NUM} font-bold`}>{formatYen(row.netSales)}</td>
                <td className={NUM}>{row.count.toLocaleString("ja-JP")}</td>
                <td className="px-2 py-2 min-w-[120px]">
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 rounded bg-slate-100" aria-hidden="true">
                      <div
                        className="h-2 rounded bg-primary"
                        style={{ width: `${share === null ? 0 : Math.max(0, Math.min(1, share)) * 100}%` }}
                      />
                    </div>
                    <span className="w-16 text-right tabular-nums text-slate-700">{formatPercent(share)}</span>
                  </div>
                </td>
                <td className={NUM}>{formatYen(row.cost)}</td>
                <td className={NUM}>{formatYen(row.grossProfit)}</td>
                <td className={NUM}>{formatPercent(row.grossMargin)}</td>
                <td className={NUM}>{formatYen(row.costUnknownSales)}</td>
                <td className={NUM}>{formatYen(row.costUnknownCount)}</td>
                {compare && <td className={NUM}>{row.previousNetSales === null ? "-" : formatYen(row.previousNetSales)}</td>}
                {compare && <td className={NUM}>{formatPercent(row.changeRate, true)}</td>}
              </tr>
            );
          })}
          <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
            <td className="px-2 py-2 text-slate-900">合計</td>
            <td className={NUM}>{formatYen(totals.sales)}</td>
            <td className={NUM}>{formatYen(totals.returns)}</td>
            <td className={NUM}>{formatYen(totals.discounts)}</td>
            <td className={NUM}>{formatYen(totals.corrections)}</td>
            <td className={NUM}>{formatYen(totals.netSales)}</td>
            <td className={NUM}>{totals.count.toLocaleString("ja-JP")}</td>
            <td className="px-2 py-2 text-slate-700">{totals.netSales > 0 ? "100.0%" : "-"}</td>
            <td className={NUM}>{formatYen(totals.cost)}</td>
            <td className={NUM}>{formatYen(totals.grossProfit)}</td>
            <td className={NUM}>{formatPercent(totals.grossMargin)}</td>
            <td className={NUM}>{formatYen(totals.costUnknownSales)}</td>
            <td className={NUM}>{formatYen(totals.costUnknownCount)}</td>
            {compare && <td className={NUM}>{totals.previousNetSales === null ? "-" : formatYen(totals.previousNetSales)}</td>}
            {compare && <td className={NUM}>{formatPercent(totals.changeRate, true)}</td>}
          </tr>
        </tbody>
      </table>
    </TableScroll>
  );
}
