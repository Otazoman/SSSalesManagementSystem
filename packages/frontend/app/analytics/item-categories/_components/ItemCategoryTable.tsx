"use client";

import { Button } from "../../../_shared/ui/Button";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import type { ItemCategoryRecord } from "shared/analytics/item-categories";

interface ItemCategoryTableProps {
  rows: ItemCategoryRecord[];
  selectedCode: string | null;
  canUpdate: boolean;
  canDelete: boolean;
  busy: boolean;
  onSelect: (code: string) => void;
  onEdit: (row: ItemCategoryRecord) => void;
  onDelete: (row: ItemCategoryRecord) => void;
}

const HEAD = "px-3 py-2 text-left text-xs font-bold text-slate-800";
const CELL = "px-3 py-2 text-sm text-slate-800";

/** 分類の一覧。行の「品目を編集」で、その分類の紐づけを下の欄で編集する */
export function ItemCategoryTable({ rows, selectedCode, canUpdate, canDelete, busy, onSelect, onEdit, onDelete }: ItemCategoryTableProps) {
  if (rows.length === 0) {
    return <p className="rounded-lg border border-slate-200 bg-white p-6 text-center text-sm text-slate-700">分類がありません。</p>;
  }
  return (
    <TableScroll minWidth={760} className="overflow-y-auto max-h-[520px]">
      <table className="min-w-full divide-y divide-slate-200 bg-white">
        <thead className="bg-slate-50">
          <tr>
            <th className={HEAD}>分類コード</th>
            <th className={HEAD}>分類名</th>
            <th className={`${HEAD} text-right`}>並び順</th>
            <th className={HEAD}>有効</th>
            <th className={`${HEAD} text-right`}>品目数</th>
            <th className={HEAD}>操作</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.code} className={row.code === selectedCode ? "bg-blue-50" : undefined}>
              <td className={`${CELL} font-mono`}>{row.code}</td>
              <td className={CELL}>{row.name}</td>
              <td className={`${CELL} text-right`}>{row.sortOrder}</td>
              <td className={CELL}>{row.isActive ? "有効" : <span className="text-slate-800">無効</span>}</td>
              <td className={`${CELL} text-right`}>{row.itemCount}</td>
              <td className={`${CELL} space-x-2 whitespace-nowrap`}>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSelect(row.code)}>
                  {row.code === selectedCode ? "品目を編集中" : "品目を編集"}
                </Button>
                {canUpdate && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => onEdit(row)}>
                    編集
                  </Button>
                )}
                {canDelete && (
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => onDelete(row)}>
                    削除
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
