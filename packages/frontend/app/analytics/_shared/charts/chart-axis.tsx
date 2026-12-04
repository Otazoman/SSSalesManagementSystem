import { CHART_COLORS } from "./chart-palette";
import { truncateLabel } from "./chart-scale";
import type { PlotArea } from "./chart-layout";

const TEXT_SIZE = 12;

interface ValueAxisProps {
  ticks: number[];
  /** 値を画面の y 座標へ写す関数 */
  y: (value: number) => number;
  plot: PlotArea;
  side: "left" | "right";
  format: (value: number) => string;
  /** 左の軸だけ補助線を引く(右の軸と重ねない) */
  grid?: boolean;
}

/** 縦の軸の目盛りの文字と、必要なら補助線 */
export function ValueAxis({ ticks, y, plot, side, format, grid = false }: ValueAxisProps) {
  const labelX = side === "left" ? plot.left - 8 : plot.right + 8;
  const anchor = side === "left" ? "end" : "start";
  return (
    <g>
      {ticks.map((tick) => {
        const yPos = y(tick);
        return (
          <g key={tick}>
            {grid && (
              <line x1={plot.left} x2={plot.right} y1={yPos} y2={yPos} stroke={CHART_COLORS.grid} strokeWidth={1} />
            )}
            <text
              x={labelX}
              y={yPos}
              textAnchor={anchor}
              dominantBaseline="middle"
              fontSize={TEXT_SIZE}
              fill={CHART_COLORS.text}
            >
              {format(tick)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

interface CategoryLabelsProps {
  labels: Array<{ label: string; x: number }>;
  plot: PlotArea;
}

/** 横の分類名(斜めに書く。長い名前は切り、全文は <title> で出す) */
export function CategoryLabels({ labels, plot }: CategoryLabelsProps) {
  return (
    <g>
      {labels.map(({ label, x }, index) => (
        <text
          key={`${index}-${label}`}
          x={x}
          y={plot.bottom + 8}
          transform={`rotate(-35 ${x} ${plot.bottom + 8})`}
          textAnchor="end"
          fontSize={TEXT_SIZE}
          fill={CHART_COLORS.text}
        >
          <title>{label}</title>
          {truncateLabel(label)}
        </text>
      ))}
    </g>
  );
}
