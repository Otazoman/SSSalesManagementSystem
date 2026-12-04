"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  SALES_GROUP_BY_LABELS,
  SALES_GROUP_BY_VALUES,
  type SalesAnalyticsResponse,
  type SalesGroupBy,
} from "shared/analytics/sales";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { Button } from "../../_shared/ui/Button";
import { FormActions } from "../../_shared/ui/FormActions";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { apiFetch, apiFetchShared } from "../../_shared/hooks/use-api-fetch";
import { fetchPartnersOfTypes } from "../../_shared/partner-options";
import {
  parseFiscalYearStartMonth,
  presetPeriod,
  SALES_PRESET_LABELS,
  type SalesPeriod,
  type SalesPresetKey,
} from "./_lib/period-presets";
import { SALES_CSV_ROW_LIMIT, salesResultCsv } from "./_lib/sales-csv";
import { SalesResultTable } from "./_components/SalesResultTable";

interface NamedOption {
  id: string;
  name: string;
}

const PRESET_KEYS: SalesPresetKey[] = ["thisFiscalYear", "previousFiscalYear", "thisMonth", "previousMonth"];
const INPUT = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
const LABEL = "mb-1 block text-xs font-bold text-slate-800";

function downloadCsv(text: string, fileName: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  window.URL.revokeObjectURL(url);
}

export default function AnalyticsSalesPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();

  const [fiscalStartMonth, setFiscalStartMonth] = useState(4);
  const [period, setPeriod] = useState<SalesPeriod>(() => presetPeriod("thisFiscalYear", 4));
  // 利用者が期間を触った後は、会社設定の読み込みで期間を上書きしない
  const periodEditedRef = useRef(false);
  const [groupBy, setGroupBy] = useState<SalesGroupBy>("month");
  const [partnerId, setPartnerId] = useState("");
  const [itemId, setItemId] = useState("");
  const [compare, setCompare] = useState(false);
  const [partners, setPartners] = useState<NamedOption[]>([]);
  const [items, setItems] = useState<NamedOption[]>([]);
  const [result, setResult] = useState<SalesAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [csvError, setCsvError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    apiFetchShared<{ fiscal_year_start_month?: unknown }>("/api/company-settings")
      .then((settings) => {
        if (cancelled) return;
        const month = parseFiscalYearStartMonth(settings?.fiscal_year_start_month);
        setFiscalStartMonth(month);
        if (!periodEditedRef.current) setPeriod(presetPeriod("thisFiscalYear", month));
      })
      .catch(() => {
        // 会社設定が読めない時は既定の 4 月のまま
      });
    fetchPartnersOfTypes<NamedOption>(["CUSTOMER", "BOTH"])
      .then((list) => !cancelled && setPartners(list))
      .catch(() => !cancelled && setPartners([]));
    apiFetch<NamedOption[]>("/api/products")
      .then((list) => !cancelled && setItems(Array.isArray(list) ? list : []))
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, []);

  const applyPreset = (key: SalesPresetKey) => {
    setPeriod(presetPeriod(key, fiscalStartMonth));
    periodEditedRef.current = true;
  };

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    setError(undefined);
    setCsvError(undefined);
    if (!period.from || !period.to) {
      setError("期間(開始日・終了日)を指定してください");
      return;
    }
    if (period.from > period.to) {
      setError("開始日は終了日以前にしてください");
      return;
    }
    const params = new URLSearchParams({
      from: period.from,
      to: period.to,
      groupBy,
      compare: String(compare),
    });
    if (partnerId) params.set("partnerId", partnerId);
    if (itemId) params.set("itemId", itemId);
    setLoading(true);
    try {
      const data = await apiFetch<SalesAnalyticsResponse>(`/api/analytics/sales?${params.toString()}`, {
        defaultErrorMessage: "集計に失敗しました",
      });
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "集計に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  const downloadResultCsv = () => {
    if (!result) return;
    if (result.rows.length > SALES_CSV_ROW_LIMIT) {
      setCsvError(`件数が多すぎます。条件を絞ってください(上限 ${SALES_CSV_ROW_LIMIT.toLocaleString("ja-JP")} 行)`);
      return;
    }
    downloadCsv(salesResultCsv(result), `sales_analysis_${result.groupBy}_${result.from}_${result.to}.csv`);
  };

  if (permsLoading) return <LoadingGate />;
  if (!canRead) {
    return (
      <AccessDeniedInline
        title="🔒 この画面を閲覧する権限がありません"
        description="管理者にお問い合わせください。"
      />
    );
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="📊 売上・粗利の分析"
        description="期間・条件を指定して、売上・返品・値引・訂正の純額と粗利を集計します。金額は税抜・円です。"
      />

      <form onSubmit={search} className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
        <div>
          <p className="mb-2 text-xs font-bold text-slate-800">期間(売上日)</p>
          <div className="flex flex-wrap gap-2">
            {PRESET_KEYS.map((key) => (
              <Button key={key} variant="secondary" size="sm" onClick={() => applyPreset(key)}>
                {SALES_PRESET_LABELS[key]}
              </Button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label>
              <span className={LABEL}>開始日</span>
              <input
                type="date"
                aria-label="開始日"
                className={INPUT}
                value={period.from}
                onChange={(e) => {
                  setPeriod((p) => ({ ...p, from: e.target.value }));
                  periodEditedRef.current = true;
                }}
              />
            </label>
            <label>
              <span className={LABEL}>終了日</span>
              <input
                type="date"
                aria-label="終了日"
                className={INPUT}
                value={period.to}
                onChange={(e) => {
                  setPeriod((p) => ({ ...p, to: e.target.value }));
                  periodEditedRef.current = true;
                }}
              />
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label>
            <span className={LABEL}>集計の単位</span>
            <select className={INPUT} value={groupBy} onChange={(e) => setGroupBy(e.target.value as SalesGroupBy)}>
              {SALES_GROUP_BY_VALUES.map((value) => (
                <option key={value} value={value}>
                  {SALES_GROUP_BY_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={LABEL}>取引先(任意)</span>
            <select className={INPUT} value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              <option value="">すべての取引先</option>
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={LABEL}>品目(任意)</span>
            <select className={INPUT} value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">すべての品目</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm font-bold text-slate-800">
            <input
              type="checkbox"
              className="h-4 w-4 accent-slate-900"
              checked={compare}
              onChange={(e) => setCompare(e.target.checked)}
            />
            前年と比べる
          </label>
        </div>

        <FormActions
          mode="create"
          submitLabel="集計"
          loading={loading}
          extra={
            <Button variant="secondary" onClick={downloadResultCsv} disabled={!result}>
              CSV ダウンロード
            </Button>
          }
        />
        <MessageBanner error={error ?? csvError} />
      </form>

      {result && (
        <section className="space-y-3">
          <p className="text-xs font-bold text-slate-800">
            {result.from} 〜 {result.to}(集計の単位: {SALES_GROUP_BY_LABELS[result.groupBy]})
            {result.compare && result.previousFrom && result.previousTo
              ? ` / 前年: ${result.previousFrom} 〜 ${result.previousTo}`
              : ""}
          </p>
          {result.rows.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-white p-6 text-center text-sm text-slate-700">
              該当する売上はありません。
            </p>
          ) : (
            <SalesResultTable result={result} />
          )}
          <p className="text-xs text-slate-700">
            粗利 = 原価が分かる純売上 − 原価。原価は品目ごとの期間内の仕入の平均単価で計算しています。品目が無い明細と、期間に仕入の無い品目の売上は原価不明として粗利から外し、別の列に示します。
          </p>
        </section>
      )}
    </div>
  );
}
