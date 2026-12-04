"use client";

import type { InventoryCostClosingRow } from "shared/accounting/inventory-cost-closing";
import { Button } from "../../../_shared/ui/Button";
import { StatusBadge } from "../../../_shared/ui/StatusBadge";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import { formatJstDateTime, formatMonthLabel } from "../_lib/format";

interface Props {
  closings: InventoryCostClosingRow[];
  canUpdate: boolean;
  busy: boolean;
  selectedMonth: string | null;
  onShowDetail: (month: string) => void;
  onReclose: (month: string) => void;
}

const TH = "px-3 py-2 text-left text-xs font-bold text-slate-800 whitespace-nowrap";
const TD = "px-3 py-2 text-xs text-slate-800 whitespace-nowrap";

// 締めた月の一覧(締めた日時・人・警告)。明細の表示と、その月以降の締め直し
export function ClosedMonthsTable({ closings, canUpdate, busy, selectedMonth, onShowDetail, onReclose }: Props) {
  if (closings.length === 0) {
    return <p className="text-sm text-slate-700">まだ締めた月はありません。</p>;
  }
  return (
    <TableScroll minWidth={640}>
      <table className="min-w-full divide-y divide-slate-200">
        <thead className="bg-slate-50">
          <tr>
            <th className={TH}>月</th>
            <th className={TH}>締めた日時(日本時間)</th>
            <th className={TH}>締めた人</th>
            <th className={TH}>状態</th>
            <th className={TH}>操作</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {closings.map((row) => (
            <tr key={row.month} className={selectedMonth === row.month ? "bg-slate-50" : undefined}>
              <td className={`${TD} font-bold text-slate-900`}>{formatMonthLabel(row.month)}</td>
              <td className={TD}>{formatJstDateTime(row.closedAt)}</td>
              <td className={TD}>{row.closedBy}</td>
              <td className={TD}>
                {row.warning ? (
                  <StatusBadge label="締め直してください" tone="amber" />
                ) : (
                  <StatusBadge label="締め済み" tone="emerald" />
                )}
              </td>
              <td className={TD}>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => onShowDetail(row.month)}>
                    明細
                  </Button>
                  {canUpdate && (
                    <Button type="button" variant="secondary" size="sm" onClick={() => onReclose(row.month)} disabled={busy}>
                      この月から締め直す
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
