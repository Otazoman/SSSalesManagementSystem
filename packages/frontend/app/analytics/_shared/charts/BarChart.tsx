import { CHART_COLORS, CHART_THEMES, type ChartTheme } from "./chart-palette";
import { axisFor, formatYen, linearScale } from "./chart-scale";
import { CHART_HEIGHT, CHART_WIDTH, plotArea } from "./chart-layout";
import { CategoryLabels, ValueAxis } from "./chart-axis";

export interface BarChartDatum {
  label: string;
  value: number;
  /** 第2系列(前年など)の値。null は棒を出さない */
  compareValue?: number | null;
}

interface BarChartProps {
  data: BarChartDatum[];
  /** 第1系列の名前(凡例・棒の説明に使う) */
  valueLabel: string;
  /** 第2系列の名前。指定した時だけ第2系列の棒と凡例を出す */
  compareLabel?: string;
  /** 図全体の説明(スクリーンリーダー用) */
  ariaLabel: string;
  /** 棒の色の組(画面ごと)。省略時は既定の青 */
  theme?: ChartTheme;
}

const BAR_GROUP_RATIO = 0.7;

/** 分類ごとの縦棒グラフ(負の値にも対応。基準線は 0)。SVG だけで描く */
export function BarChart({ data, valueLabel, compareLabel, ariaLabel, theme = CHART_THEMES.default }: BarChartProps) {
  if (data.length === 0) return null;
  const compareName = compareLabel ?? null;
  const plot = plotArea();
  const values = data.flatMap((d) => (compareName !== null && d.compareValue != null ? [d.value, d.compareValue] : [d.value]));
  const { domain, ticks } = axisFor(values);
  const y = linearScale(domain, [plot.bottom, plot.top]);
  const zeroY = y(0);

  const groupWidth = (plot.right - plot.left) / data.length;
  const seriesCount = compareName !== null ? 2 : 1;
  const barWidth = (groupWidth * BAR_GROUP_RATIO) / seriesCount;
  const groupInset = (groupWidth - barWidth * seriesCount) / 2;
  // 負の値の棒は、系列によらず負の色にする(符号が色で分かる)
  const colorOf = (value: number, base: string) => (value < 0 ? CHART_COLORS.negative : base);
  const hasNegative = data.some(
    (d) => d.value < 0 || (compareName !== null && d.compareValue != null && d.compareValue < 0),
  );

  const bars = data.flatMap((d, index) => {
    const groupX = plot.left + index * groupWidth + groupInset;
    const series: Array<{ value: number; fill: string; name: string }> = [
      { value: d.value, fill: colorOf(d.value, theme.current), name: valueLabel },
    ];
    if (compareName !== null && d.compareValue != null) {
      series.push({ value: d.compareValue, fill: colorOf(d.compareValue, theme.previous), name: compareName });
    }
    return series.map((s, slot) => {
      const top = y(s.value);
      return (
        <rect
          key={`${index}-${slot}`}
          x={groupX + slot * barWidth}
          y={Math.min(top, zeroY)}
          width={Math.max(1, barWidth - 1)}
          height={Math.abs(top - zeroY)}
          fill={s.fill}
        >
          <title>{`${d.label} ${s.name}: ${formatYen(s.value)}円`}</title>
        </rect>
      );
    });
  });

  return (
    <div className="space-y-2">
      {(compareName !== null || hasNegative) && (
        <ul className="flex flex-wrap gap-4 text-xs text-slate-800">
          <LegendItem color={theme.current} label={valueLabel} />
          {compareName !== null && <LegendItem color={theme.previous} label={compareName} />}
          {hasNegative && <LegendItem color={CHART_COLORS.negative} label="マイナスの値" />}
        </ul>
      )}
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="block h-auto w-full"
      >
        <ValueAxis ticks={ticks} y={y} plot={plot} side="left" format={formatYen} grid />
        <line x1={plot.left} x2={plot.right} y1={zeroY} y2={zeroY} stroke={CHART_COLORS.text} strokeWidth={1} />
        {bars}
        <CategoryLabels
          labels={data.map((d, index) => ({ label: d.label, x: plot.left + (index + 0.5) * groupWidth }))}
          plot={plot}
        />
      </svg>
    </div>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: color }} />
      {label}
    </li>
  );
}
