"use client";

import type { InventoryMonthDetailResponse } from "shared/accounting/inventory-cost-closing";
import { Pagination } from "../../../_shared/ui/Pagination";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import { formatJstDateTime, formatMonthLabel, formatQuantity, formatUnitCost, formatYen } from "../_lib/format";
import { MONTH_DETAIL_LIMIT_OPTIONS } from "../_hooks/useMonthDetail";

interface Props {
  detail: InventoryMonthDetailResponse | null;
  loading: boolean;
  error: string;
  limit: number;
  onPageChange: (page: number) => void;
  onLimitChange: (limit: number) => void;
}

const TH = "px-3 py-2 text-xs font-bold text-slate-800 whitespace-nowrap";
const TH_RIGHT = `${TH} text-right`;
const TD = "px-3 py-2 text-xs text-slate-800 whitespace-nowrap";
const TD_RIGHT = `${TD} text-right tabular-nums`;

// 締めた月の明細(品目ごとの期首・仕入・期末の数量と金額、単価)
export function MonthDetailTable({ detail, loading, error, limit, onPageChange, onLimitChange }: Props) {
  if (error) return <p className="text-sm text-rose-700">{error}</p>;
  if (!detail) return <p className="text-sm text-slate-700">{loading ? "読み込み中..." : "月を選んでください。"}</p>;

  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-700">
        {formatMonthLabel(detail.month)} の締め(締めた日時 {formatJstDateTime(detail.closedAt)}・締めた人 {detail.closedBy})
        {detail.warning && <span className="ml-2 font-bold text-amber-800">締めた後に仕入が変わっています。締め直してください</span>}
      </p>
      <TableScroll minWidth={1000}>
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className={TH}>品目</th>
              <th className={TH_RIGHT}>期首数量</th>
              <th className={TH_RIGHT}>期首金額</th>
              <th className={TH_RIGHT}>仕入数量</th>
              <th className={TH_RIGHT}>仕入金額</th>
              <th className={TH_RIGHT}>期末数量</th>
              <th className={TH_RIGHT}>期末金額</th>
              <th className={TH_RIGHT}>単価</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {detail.data.length === 0 ? (
              <tr>
                <td colSpan={8} className={`${TD} text-slate-700`}>
                  この月の対象の品目はありません
                </td>
              </tr>
            ) : (
              detail.data.map((row) => (
                <tr key={row.itemId}>
                  <td className={TD}>{row.itemName ?? row.itemId}</td>
                  <td className={TD_RIGHT}>{formatQuantity(row.openingQuantity)}</td>
                  <td className={TD_RIGHT}>{formatYen(row.openingValue)}</td>
                  <td className={TD_RIGHT}>{formatQuantity(row.purchaseQuantity)}</td>
                  <td className={TD_RIGHT}>{formatYen(row.purchaseValue)}</td>
                  <td className={TD_RIGHT}>{formatQuantity(row.closingQuantity)}</td>
                  <td className={TD_RIGHT}>{formatYen(row.closingValue)}</td>
                  <td className={TD_RIGHT}>{formatUnitCost(row.unitCost)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableScroll>
      <Pagination
        paginationEnabled
        page={detail.pagination.page}
        totalPages={detail.pagination.totalPages}
        total={detail.pagination.total}
        limit={limit}
        onPageChange={onPageChange}
        onLimitChange={onLimitChange}
        limitOptions={MONTH_DETAIL_LIMIT_OPTIONS}
      />
      {loading && <p className="text-xs text-slate-700">読み込み中...</p>}
    </div>
  );
}
