"use client";

import { useState } from "react";
import { todayJst } from "shared/date/jst-date";
import type { AnalyticsStockResponse, AnalyticsStockRow, AnalyticsStockValuation } from "shared/analytics/inventory";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { Button } from "../../../_shared/ui/Button";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import type { MasterOption } from "../_hooks/useAnalyticsMasters";
import { useFiscalPeriod } from "../_hooks/useFiscalPeriod";
import { downloadCsv, toCsvText } from "../_lib/csv";
import { csvDateText, EMPTY_TEXT, formatJstDateText, formatQuantity, formatUnitCost, formatYen } from "../_lib/format";
import {
  INPUT_CLASS,
  LABEL_CLASS,
  NOTE_CLASS,
  TD_CLASS,
  TD_EMPTY_CLASS,
  TD_RIGHT_CLASS,
  TH_CLASS,
  TH_RIGHT_CLASS,
} from "../_lib/styles";

const CSV_HEADERS = ["品目", "在庫数量", "引当済み", "有効在庫", "最後に動いた日", "経過日数", "評価単価", "在庫金額"];
const UNKNOWN_COST_TEXT = "単価不明";

const VALUATION_OPTIONS: { value: AnalyticsStockValuation; label: string }[] = [
  { value: "lastPurchase", label: "最終仕入原価法" },
  { value: "totalAverage", label: "総平均法" },
  { value: "monthlyAverage", label: "月別総平均法(締めた月)" },
];

const VALUATION_LABEL: Record<AnalyticsStockValuation, string> = {
  lastPurchase: "最終仕入原価法",
  totalAverage: "総平均法",
  monthlyAverage: "月別総平均法",
};

// 締めた月(YYYY-MM)を「2026年10月」の形にする
function formatCostMonth(month: string): string {
  const [year, mo] = month.split("-");
  return `${year}年${Number(mo)}月`;
}

interface Props {
  warehouses: MasterOption[];
}

// 在庫の分析: 品目ごとの在庫数量・引当・有効在庫・評価単価と在庫金額(金額の合計つき)
export function StockTab({ warehouses }: Props) {
  const [warehouseId, setWarehouseId] = useState("");
  const [staleDays, setStaleDays] = useState("");
  const [valuation, setValuation] = useState<AnalyticsStockValuation>("lastPurchase");
  // 総平均法の期間(既定は今年度。最終仕入原価法では使わない)
  const { period, setPeriod, resetPeriod } = useFiscalPeriod();
  const [result, setResult] = useState<AnalyticsStockResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const search = async () => {
    if (valuation === "totalAverage" && (!period.from || !period.to)) {
      setError("総平均法は期間の開始日と終了日を指定してください");
      return;
    }
    const params = new URLSearchParams();
    if (warehouseId) params.set("warehouseId", warehouseId);
    if (staleDays.trim() !== "") params.set("staleDays", staleDays.trim());
    params.set("valuation", valuation);
    if (valuation === "totalAverage") {
      params.set("from", period.from);
      params.set("to", period.to);
    }
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<AnalyticsStockResponse>(
        `/api/analytics/inventory/stock?${params.toString()}`,
        { defaultErrorMessage: "在庫の集計に失敗しました" },
      );
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "在庫の集計に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  const clearConditions = () => {
    setWarehouseId("");
    setStaleDays("");
    setValuation("lastPurchase");
    resetPeriod();
    setResult(null);
    setError("");
  };

  const downloadRows = () => {
    if (!result) return;
    const csv = toCsvText(
      CSV_HEADERS,
      result.rows.map((r: AnalyticsStockRow) => [
        r.itemName ?? r.itemId,
        r.stockQuantity,
        r.reservedQuantity,
        r.availableQuantity,
        csvDateText(r.lastMovedAt),
        r.daysSinceLastMove ?? "",
        r.unitCost === null ? UNKNOWN_COST_TEXT : r.unitCost,
        r.stockValue ?? "",
      ]),
    );
    downloadCsv(`在庫_${VALUATION_LABEL[result.valuation]}_${todayJst()}.csv`, csv);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3 bg-white p-4 rounded-xl border border-slate-200">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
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
          <div>
            <label className={LABEL_CLASS} htmlFor="stock-valuation">評価の方法</label>
            <select
              id="stock-valuation"
              className={INPUT_CLASS}
              value={valuation}
              onChange={(e) => setValuation(e.target.value as AnalyticsStockValuation)}
            >
              {VALUATION_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
        </div>
        {valuation === "totalAverage" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLASS} htmlFor="stock-period-from">期間(開始)</label>
              <input
                id="stock-period-from"
                type="date"
                className={INPUT_CLASS}
                value={period.from}
                onChange={(e) => setPeriod({ ...period, from: e.target.value })}
              />
            </div>
            <div>
              <label className={LABEL_CLASS} htmlFor="stock-period-to">期間(終了)</label>
              <input
                id="stock-period-to"
                type="date"
                className={INPUT_CLASS}
                value={period.to}
                onChange={(e) => setPeriod({ ...period, to: e.target.value })}
              />
            </div>
          </div>
        )}
      </div>

      <p className={NOTE_CLASS}>
        評価の方法。最終仕入原価法: 今日までの承認済みの仕入のうち、品目ごとに最新の仕入の単価を使います。
        総平均法: 選んだ期間の承認済みの仕入の金額の合計から返品・値引・訂正を差し引き、純数量で割った単価を使います(小数第2位まで)。
        月別総平均法: 在庫の月次の締め(経理・統制)で締めた最後の月の単価を使います(月の途中の仕入の変更は、締め直すまで反映されません)。
        在庫金額は在庫数量 × 評価単価を円の整数に四捨五入した金額です。
        単価不明(仕入が無い品目、総平均法で純数量が 0 以下・純額が負の品目)は在庫金額を出さず、合計にも含めません。単価不明の件数は在庫のある品目だけを数えます。
        期首在庫の金額は含みません(期首の評価額を保存していないため)。在庫数量は良品の数量です。
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="primary" onClick={search} disabled={loading}>
          {loading ? "集計中..." : "集計する"}
        </Button>
        <Button type="button" variant="secondary" onClick={clearConditions}>
          条件をクリア
        </Button>
        <Button type="button" variant="secondary" onClick={downloadRows} disabled={!result || result.rows.length === 0}>
          CSVをダウンロード
        </Button>
        {result && <span className={NOTE_CLASS}>{result.rows.length.toLocaleString("ja-JP")} 件</span>}
      </div>

      <MessageBanner error={error} />

      {result === null ? (
        <p className="text-sm text-slate-700">条件を指定して「集計する」を押してください。</p>
      ) : (
        <>
          {result.valuation === "monthlyAverage" && (
            <p className="text-sm font-bold text-slate-800">
              {result.costMonth ? `${formatCostMonth(result.costMonth)}の締めの単価を使っています` : result.message}
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-white p-3 rounded-xl border border-slate-200">
              <p className="text-xs font-bold text-slate-800">在庫金額の合計(単価が分かる品目)</p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">{formatYen(result.totalStockValue)} 円</p>
            </div>
            <div className="bg-white p-3 rounded-xl border border-slate-200">
              <p className="text-xs font-bold text-slate-800">単価不明の品目(合計に含めない)</p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">{result.unknownCostCount} 品目</p>
            </div>
          </div>

          {result.rows.length === 0 ? (
            <p className="text-sm text-slate-700">該当する品目はありません。</p>
          ) : (
            <TableScroll minWidth={1040}>
              <table className="min-w-full divide-y divide-slate-200">
                <thead>
                  <tr>
                    <th className={TH_CLASS}>品目</th>
                    <th className={TH_RIGHT_CLASS}>在庫数量</th>
                    <th className={TH_RIGHT_CLASS}>引当済み</th>
                    <th className={TH_RIGHT_CLASS}>有効在庫</th>
                    <th className={TH_CLASS}>最後に動いた日</th>
                    <th className={TH_RIGHT_CLASS}>経過日数</th>
                    <th className={TH_RIGHT_CLASS}>評価単価</th>
                    <th className={TH_RIGHT_CLASS}>在庫金額</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {result.rows.map((r) => (
                    <tr key={r.itemId}>
                      <td className={TD_CLASS}>{r.itemName ?? r.itemId}</td>
                      <td className={TD_RIGHT_CLASS}>{formatQuantity(r.stockQuantity)}</td>
                      <td className={TD_RIGHT_CLASS}>{formatQuantity(r.reservedQuantity)}</td>
                      <td className={TD_RIGHT_CLASS}>{formatQuantity(r.availableQuantity)}</td>
                      <td className={r.lastMovedAt ? TD_CLASS : TD_EMPTY_CLASS}>{formatJstDateText(r.lastMovedAt)}</td>
                      <td className={r.daysSinceLastMove === null ? TD_EMPTY_CLASS : TD_RIGHT_CLASS}>
                        {r.daysSinceLastMove === null ? EMPTY_TEXT : `${r.daysSinceLastMove} 日`}
                      </td>
                      <td className={r.unitCost === null ? TD_EMPTY_CLASS : TD_RIGHT_CLASS}>
                        {r.unitCost === null ? UNKNOWN_COST_TEXT : formatUnitCost(r.unitCost)}
                      </td>
                      <td className={r.stockValue === null ? TD_EMPTY_CLASS : TD_RIGHT_CLASS}>
                        {r.stockValue === null ? EMPTY_TEXT : formatYen(r.stockValue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}
        </>
      )}
    </div>
  );
}
