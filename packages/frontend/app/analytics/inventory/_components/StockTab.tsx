"use client";

import { useState } from "react";
import { todayJst } from "shared/date/jst-date";
import type { AnalyticsStockRow } from "shared/analytics/inventory";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { Button } from "../../../_shared/ui/Button";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import type { MasterOption } from "../_hooks/useAnalyticsMasters";
import { downloadCsv, toCsvText } from "../_lib/csv";
import { csvDateText, EMPTY_TEXT, formatJstDateText, formatQuantity } from "../_lib/format";
import { INPUT_CLASS, LABEL_CLASS, NOTE_CLASS, TD_CLASS, TD_EMPTY_CLASS, TD_RIGHT_CLASS, TH_CLASS, TH_RIGHT_CLASS } from "../_lib/styles";

const CSV_HEADERS = ["品目", "在庫数量", "引当済み", "有効在庫", "最後に動いた日", "経過日数"];

interface Props {
  warehouses: MasterOption[];
}

// 在庫の分析: 品目ごとの在庫数量・引当・有効在庫と、最後に動いた日からの日数(金額は出さない)
export function StockTab({ warehouses }: Props) {
  const [warehouseId, setWarehouseId] = useState("");
  const [staleDays, setStaleDays] = useState("");
  const [rows, setRows] = useState<AnalyticsStockRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const search = async () => {
    const params = new URLSearchParams();
    if (warehouseId) params.set("warehouseId", warehouseId);
    if (staleDays.trim() !== "") params.set("staleDays", staleDays.trim());
    const query = params.toString();
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<AnalyticsStockRow[]>(
        `/api/analytics/inventory/stock${query ? `?${query}` : ""}`,
        { defaultErrorMessage: "在庫の集計に失敗しました" },
      );
      setRows(data);
    } catch (err) {
      setRows(null);
      setError(err instanceof Error ? err.message : "在庫の集計に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  const downloadRows = () => {
    if (!rows) return;
    const csv = toCsvText(
      CSV_HEADERS,
      rows.map((r) => [
        r.itemName ?? r.itemId,
        r.stockQuantity,
        r.reservedQuantity,
        r.availableQuantity,
        csvDateText(r.lastMovedAt),
        r.daysSinceLastMove ?? "",
      ]),
    );
    downloadCsv(`在庫_${todayJst()}.csv`, csv);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-white p-4 rounded-xl border border-slate-200">
        <div>
          <label className={LABEL_CLASS} htmlFor="stock-warehouse">倉庫</label>
          <select id="stock-warehouse" className={INPUT_CLASS} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">すべて</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL_CLASS} htmlFor="stock-stale-days">動きが無い日数(以上)</label>
          <input
            id="stock-stale-days"
            type="number"
            min={0}
            max={3650}
            inputMode="numeric"
            placeholder="例: 90(空欄ならすべて)"
            className={INPUT_CLASS}
            value={staleDays}
            onChange={(e) => setStaleDays(e.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="primary" onClick={search} disabled={loading}>
          {loading ? "集計中..." : "集計する"}
        </Button>
        <Button type="button" variant="secondary" onClick={downloadRows} disabled={!rows || rows.length === 0}>
          CSVをダウンロード
        </Button>
        {rows && <span className={NOTE_CLASS}>{rows.length.toLocaleString("ja-JP")} 件</span>}
      </div>

      <MessageBanner error={error} />

      {rows === null ? (
        <p className="text-sm text-slate-700">条件を指定して「集計する」を押してください。</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-700">該当する品目はありません。</p>
      ) : (
        <TableScroll minWidth={860}>
          <table className="min-w-full divide-y divide-slate-200">
            <thead>
              <tr>
                <th className={TH_CLASS}>品目</th>
                <th className={TH_RIGHT_CLASS}>在庫数量</th>
                <th className={TH_RIGHT_CLASS}>引当済み</th>
                <th className={TH_RIGHT_CLASS}>有効在庫</th>
                <th className={TH_CLASS}>最後に動いた日</th>
                <th className={TH_RIGHT_CLASS}>経過日数</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.itemId}>
                  <td className={TD_CLASS}>{r.itemName ?? r.itemId}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.stockQuantity)}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.reservedQuantity)}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.availableQuantity)}</td>
                  <td className={r.lastMovedAt ? TD_CLASS : TD_EMPTY_CLASS}>{formatJstDateText(r.lastMovedAt)}</td>
                  <td className={r.daysSinceLastMove === null ? TD_EMPTY_CLASS : TD_RIGHT_CLASS}>
                    {r.daysSinceLastMove === null ? EMPTY_TEXT : `${r.daysSinceLastMove} 日`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}
