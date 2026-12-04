"use client";

import { useChartVisibility } from "./use-chart-visibility";

/** 「グラフを表示する」の切り替え。変えると即時に保存され、集計し直さずにグラフを出し入れする */
export function ChartVisibilityToggle() {
  const { showChart, setShowChart } = useChartVisibility();
  return (
    <label className="flex items-center gap-2 self-end pb-2 text-sm font-bold text-slate-800">
      <input
        type="checkbox"
        className="h-4 w-4 accent-slate-900 bg-white"
        checked={showChart}
        onChange={(e) => setShowChart(e.target.checked)}
      />
      グラフを表示する
    </label>
  );
}
