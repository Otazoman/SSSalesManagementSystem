import type { ExtractPreviewResponse } from "shared/analytics/extract";
import { TableScroll } from "../../../_shared/ui/TableScroll";

interface ExtractPreviewTableProps {
  result: ExtractPreviewResponse | null;
}

/** 表の値(数値は桁区切り、空は「-」) */
function cellText(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "number") return value.toLocaleString("ja-JP");
  return value;
}

/** 抽出の結果(先頭の行と総件数)。CSV の行数は総件数と同じ */
export function ExtractPreviewTable({ result }: ExtractPreviewTableProps) {
  if (result === null) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-800 shadow-sm">
        条件を指定して「抽出する」を押すと、結果の先頭が表示されます。
      </div>
    );
  }

  if (result.totalCount === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-800 shadow-sm">
        条件に合うデータはありません。
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-bold text-slate-800">
        全 {result.totalCount.toLocaleString("ja-JP")} 行のうち、先頭 {result.rows.length.toLocaleString("ja-JP")} 行を表示しています
      </p>
      <TableScroll minWidth={1200}>
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50">
            <tr>
              {result.columns.map((column) => (
                <th key={column.key} className="px-3 py-2 text-left font-bold text-slate-800 border-b border-slate-200 whitespace-nowrap">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, index) => (
              <tr key={`${String(row.documentId)}-${index}`} className="border-b border-slate-100">
                {result.columns.map((column) => (
                  <td key={column.key} className="px-3 py-2 text-slate-800 whitespace-nowrap">
                    {cellText(row[column.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
