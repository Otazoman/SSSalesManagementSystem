import { TableScroll } from "../../_shared/ui/TableScroll";
import { formatCell, type AnalyticsColumn } from "./analytics-columns";

const NUM = "px-2 py-2 text-right tabular-nums whitespace-nowrap";
const HEAD = "px-2 py-2 text-right whitespace-nowrap font-bold text-slate-800";

interface AnalyticsResultTableProps<A> {
  columns: AnalyticsColumn<A>[];
  rows: Array<A & { key: string | null; name: string }>;
  totals: A;
}

/** 分析の結果の表(名称・列の定義どおりの値・合計)。幅の広い表は枠の中で横スクロールする */
export function AnalyticsResultTable<A>({ columns, rows, totals }: AnalyticsResultTableProps<A>) {
  return (
    <TableScroll minWidth={360 + columns.length * 90}>
      <table className="w-full border-collapse text-xs text-slate-900">
        <thead className="bg-slate-100">
          <tr className="border-b border-slate-200">
            <th className="px-2 py-2 text-left font-bold text-slate-800">名称</th>
            {columns.map((c) => (
              <th key={c.label} className={HEAD}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.key ?? "none"}-${row.name}-${index}`} className="border-b border-slate-100">
              <td className="px-2 py-2 font-semibold text-slate-900">{row.name}</td>
              {columns.map((c) => (
                <td key={c.label} className={NUM}>
                  {formatCell(c, c.value(row))}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
            <td className="px-2 py-2 text-slate-900">合計</td>
            {columns.map((c) => (
              <td key={c.label} className={NUM}>
                {formatCell(c, c.value(totals))}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </TableScroll>
  );
}
