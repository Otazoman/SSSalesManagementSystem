import { CHART_COLORS } from "./chart-palette";
import { axisFor, formatAxisPercent, formatYen, linearScale } from "./chart-scale";
import { CHART_HEIGHT, CHART_WIDTH, plotArea } from "./chart-layout";
import { CategoryLabels, ValueAxis } from "./chart-axis";
import { paretoPoints, type ChartItem, type ParetoPoint } from "./pareto";

interface ParetoChartProps<T extends ChartItem> {
  items: T[];
  /** 棒の値の名前(凡例・棒の説明に使う) */
  valueLabel: string;
  /** 図全体の説明(スクリーンリーダー用) */
  ariaLabel: string;
  /** 右の軸(0〜1)に引く基準線。既定は 70% と 90%。空の配列で引かない */
  referenceLines?: number[];
  /** 棒ごとの色(並べ替えた後の順番と、その行を渡す。例: ABC 分析の分類ごとの色)。省略時は既定の色 */
  barColor?: (index: number, item: ParetoPoint<T>) => string;
  /** 凡例の代わりに出す棒の色の説明(例: A・B・C)。省略時は値の名前と既定の色 */
  barLegend?: { label: string; color: string }[];
  /** true なら値で並べ替えず、渡された順のまま描く(呼び出し側が並べた順を保つ)。既定は false(値の大きい順) */
  preserveOrder?: boolean;
}

const DEFAULT_REFERENCE_LINES = [0.7, 0.9];
const RIGHT_TICKS = [0, 0.2, 0.4, 0.6, 0.8, 1];
const BAR_GROUP_RATIO = 0.7;

/** パレート図(値の大きい順の棒 + 累計の比率の折れ線)。左の軸は値、右の軸は 0〜100% */
export function ParetoChart<T extends ChartItem>({
  items,
  valueLabel,
  ariaLabel,
  referenceLines = DEFAULT_REFERENCE_LINES,
  barColor,
  barLegend,
  preserveOrder = false,
}: ParetoChartProps<T>) {
  const points = paretoPoints(items, { preserveOrder });
  if (points.length === 0) return null;
  const plot = plotArea(56);
  const { domain, ticks } = axisFor(points.map((p) => p.value));
  const y = linearScale(domain, [plot.bottom, plot.top]);
  const yRatio = linearScale({ min: 0, max: 1 }, [plot.bottom, plot.top]);
  const zeroY = y(0);

  const groupWidth = (plot.right - plot.left) / points.length;
  const barWidth = groupWidth * BAR_GROUP_RATIO;
  const centerX = (index: number) => plot.left + (index + 0.5) * groupWidth;

  const linePoints = points.map((p, index) => `${centerX(index)},${yRatio(p.cumulativeRatio)}`).join(" ");

  return (
    <div className="space-y-2">
      <ul className="flex flex-wrap gap-4 text-xs text-slate-800">
        {barLegend ? (
          barLegend.map((entry) => <LegendBar key={entry.label} label={entry.label} color={entry.color} />)
        ) : (
          <LegendBar label={valueLabel} color={CHART_COLORS.current} />
        )}
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-0.5 w-4" style={{ backgroundColor: CHART_COLORS.line }} />
          累計の比率(右の軸)
        </li>
        {referenceLines.length > 0 && (
          <li className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block w-4 border-t border-dashed"
              style={{ borderColor: CHART_COLORS.reference }}
            />
            基準線: {referenceLines.map((r) => formatAxisPercent(r)).join("・")}
          </li>
        )}
      </ul>
      <svg role="img" aria-label={ariaLabel} viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} className="block h-auto w-full">
        <ValueAxis ticks={ticks} y={y} plot={plot} side="left" format={formatYen} grid />
        <ValueAxis ticks={RIGHT_TICKS} y={yRatio} plot={plot} side="right" format={formatAxisPercent} />
        <line x1={plot.left} x2={plot.right} y1={zeroY} y2={zeroY} stroke={CHART_COLORS.text} strokeWidth={1} />
        {referenceLines.map((ratio) => (
          <line
            key={`ref-${ratio}`}
            x1={plot.left}
            x2={plot.right}
            y1={yRatio(ratio)}
            y2={yRatio(ratio)}
            stroke={CHART_COLORS.reference}
            strokeWidth={1}
            strokeDasharray="4 3"
          />
        ))}
        {points.map((p, index) => {
          const top = y(p.value);
          return (
            <rect
              key={`bar-${index}`}
              x={centerX(index) - barWidth / 2}
              y={Math.min(top, zeroY)}
              width={Math.max(1, barWidth)}
              height={Math.abs(top - zeroY)}
              fill={barColor ? barColor(index, p) : CHART_COLORS.current}
            >
              <title>{`${p.label} ${valueLabel}: ${formatYen(p.value)}円`}</title>
            </rect>
          );
        })}
        <polyline points={linePoints} fill="none" stroke={CHART_COLORS.line} strokeWidth={2} />
        {points.map((p, index) => (
          <circle
            key={`dot-${index}`}
            cx={centerX(index)}
            cy={yRatio(p.cumulativeRatio)}
            r={3}
            fill={CHART_COLORS.line}
          >
            <title>{`${p.label} 累計: ${(p.cumulativeRatio * 100).toFixed(1)}%`}</title>
          </circle>
        ))}
        <CategoryLabels labels={points.map((p, index) => ({ label: p.label, x: centerX(index) }))} plot={plot} />
      </svg>
    </div>
  );
}

function LegendBar({ label, color }: { label: string; color: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: color }} />
      {label}
    </li>
  );
}
