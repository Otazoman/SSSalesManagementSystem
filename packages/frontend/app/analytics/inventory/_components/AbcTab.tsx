"use client";

import { useEffect, useRef, useState } from "react";
import { todayJst } from "shared/date/jst-date";
import type { AnalyticsAbcResponse, AnalyticsAbcRow } from "shared/analytics/inventory";
import { apiFetch, apiFetchShared } from "../../../_shared/hooks/use-api-fetch";
import { Button } from "../../../_shared/ui/Button";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import { parseFiscalYearStartMonth, presetPeriod } from "../../sales/_lib/period-presets";
import { downloadCsv, toCsvText } from "../_lib/csv";
import { formatPercent, formatYen } from "../_lib/format";
import { INPUT_CLASS, LABEL_CLASS, NOTE_CLASS, TD_CLASS, TD_RIGHT_CLASS, TH_CLASS, TH_RIGHT_CLASS } from "../_lib/styles";

const CSV_HEADERS = ["順位", "品目", "売上", "返品", "値引", "訂正", "純売上", "累積比率", "区分"];

// 既定の期間: 年度の開始日(会社設定の開始月の 1 日)から今日まで。開始日は売上の分析の画面と同じ計算
function defaultPeriod(startMonth: number): { from: string; to: string } {
  return { from: presetPeriod("thisFiscalYear", startMonth).from, to: todayJst() };
}

// ABC分析: 期間の純売上を品目ごとに多い順に並べ、累積比率で A(70%まで)・B(90%まで)・C に分ける
export function AbcTab() {
  // 既定の期間: 会社設定の年度の開始月から今日まで(今年度)。設定が読めるまでは 4 月始まり
  const [initial] = useState(() => defaultPeriod(4));
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  // 利用者が期間を触った後は、会社設定の読み込みで期間を上書きしない
  const periodEditedRef = useRef(false);
  const [result, setResult] = useState<AnalyticsAbcResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    apiFetchShared<{ fiscal_year_start_month?: unknown }>("/api/company-settings")
      .then((settings) => {
        if (cancelled || periodEditedRef.current) return;
        const period = defaultPeriod(parseFiscalYearStartMonth(settings?.fiscal_year_start_month));
        setFrom(period.from);
        setTo(period.to);
      })
      .catch(() => {
        // 会社設定が読めない時は既定の 4 月のまま
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const search = async () => {
    if (!from || !to) {
      setError("期間の開始日と終了日を指定してください");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<AnalyticsAbcResponse>(
        `/api/analytics/inventory/abc?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        { defaultErrorMessage: "ABC分析の集計に失敗しました" },
      );
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "ABC分析の集計に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  const downloadRows = () => {
    if (!result) return;
    const csv = toCsvText(
      CSV_HEADERS,
      result.rows.map((r: AnalyticsAbcRow) => [
        r.rank,
        r.itemName ?? r.itemId,
        r.saleAmount,
        r.returnAmount,
        r.discountAmount,
        r.correctionAmount,
        r.netAmount,
        `${(r.cumulativeShare * 100).toFixed(1)}%`,
        r.classification,
      ]),
    );
    downloadCsv(`ABC分析_${result.from}_${result.to}.csv`, csv);
  };

  const countOf = (cls: AnalyticsAbcRow["classification"]) => result?.rows.filter((r) => r.classification === cls).length ?? 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-white p-4 rounded-xl border border-slate-200">
        <div>
          <label className={LABEL_CLASS} htmlFor="abc-from">期間(開始)</label>
          <input
            id="abc-from"
            type="date"
            className={INPUT_CLASS}
            value={from}
            onChange={(e) => {
              periodEditedRef.current = true;
              setFrom(e.target.value);
            }}
          />
        </div>
        <div>
          <label className={LABEL_CLASS} htmlFor="abc-to">期間(終了)</label>
          <input
            id="abc-to"
            type="date"
            className={INPUT_CLASS}
            value={to}
            onChange={(e) => {
              periodEditedRef.current = true;
              setTo(e.target.value);
            }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="primary" onClick={search} disabled={loading}>
          {loading ? "集計中..." : "集計する"}
        </Button>
        <Button type="button" variant="secondary" onClick={downloadRows} disabled={!result || result.rows.length === 0}>
          CSVをダウンロード
        </Button>
      </div>

      <MessageBanner error={error} />

      {result === null ? (
        <p className="text-sm text-slate-700">期間を指定して「集計する」を押してください。</p>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white p-3 rounded-xl border border-slate-200">
              <p className="text-xs font-bold text-slate-800">純売上の合計(税抜)</p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">{formatYen(result.netTotal)} 円</p>
            </div>
            <div className="bg-white p-3 rounded-xl border border-slate-200">
              <p className="text-xs font-bold text-slate-800">A(累積 70% まで)</p>
              <p className="text-lg font-bold text-slate-900">{countOf("A")} 品目</p>
            </div>
            <div className="bg-white p-3 rounded-xl border border-slate-200">
              <p className="text-xs font-bold text-slate-800">B(累積 90% まで)</p>
              <p className="text-lg font-bold text-slate-900">{countOf("B")} 品目</p>
            </div>
            <div className="bg-white p-3 rounded-xl border border-slate-200">
              <p className="text-xs font-bold text-slate-800">C(それ以外)</p>
              <p className="text-lg font-bold text-slate-900">{countOf("C")} 品目</p>
            </div>
            <div className="bg-white p-3 rounded-xl border border-slate-200">
              <p className="text-xs font-bold text-slate-800">品目が無い明細(対象外)</p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">
                {formatYen(result.unassignedAmount)} 円({result.unassignedCount} 件)
              </p>
            </div>
          </div>

          <p className={NOTE_CLASS}>
            累積比率の基準はプラスの純売上の合計({formatYen(result.positiveNetTotal)} 円)。純売上が 0 以下の品目は C に入り、一覧の末尾に並びます。
          </p>

          {result.rows.length === 0 ? (
            <p className="text-sm text-slate-700">この期間に承認済みの売上はありません。</p>
          ) : (
            <TableScroll minWidth={960}>
              <table className="min-w-full divide-y divide-slate-200">
                <thead>
                  <tr>
                    <th className={TH_RIGHT_CLASS}>順位</th>
                    <th className={TH_CLASS}>品目</th>
                    <th className={TH_RIGHT_CLASS}>売上</th>
                    <th className={TH_RIGHT_CLASS}>返品</th>
                    <th className={TH_RIGHT_CLASS}>値引</th>
                    <th className={TH_RIGHT_CLASS}>訂正</th>
                    <th className={TH_RIGHT_CLASS}>純売上</th>
                    <th className={TH_RIGHT_CLASS}>累積比率</th>
                    <th className={TH_CLASS}>区分</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {result.rows.map((r) => (
                    <tr key={r.itemId}>
                      <td className={TD_RIGHT_CLASS}>{r.rank}</td>
                      <td className={TD_CLASS}>{r.itemName ?? r.itemId}</td>
                      <td className={TD_RIGHT_CLASS}>{formatYen(r.saleAmount)}</td>
                      <td className={TD_RIGHT_CLASS}>{formatYen(r.returnAmount)}</td>
                      <td className={TD_RIGHT_CLASS}>{formatYen(r.discountAmount)}</td>
                      <td className={TD_RIGHT_CLASS}>{formatYen(r.correctionAmount)}</td>
                      <td className={TD_RIGHT_CLASS}>{formatYen(r.netAmount)}</td>
                      <td className={TD_RIGHT_CLASS}>{formatPercent(r.cumulativeShare)}</td>
                      <td className={`${TD_CLASS} font-bold`}>{r.classification}</td>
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
