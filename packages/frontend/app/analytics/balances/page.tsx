"use client";

import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { Button } from "../../_shared/ui/Button";
import { TableScroll } from "../../_shared/ui/TableScroll";
import { todayJst } from "shared/date/jst-date";
import type { BalanceKind, BalancesResponse } from "shared/analytics/balances";
import { balanceCsv, buildBalanceTable } from "./_lib/balances-table";

const KIND_LABELS: Record<BalanceKind, string> = {
  receivable: "売掛(得意先)",
  payable: "買掛(仕入先)",
};

function formatAmount(value: number): string {
  if (value === 0) return "-";
  return value.toLocaleString("ja-JP");
}

export default function AnalyticsBalancesPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();
  const [kind, setKind] = useState<BalanceKind>("receivable");
  const [draftAsOf, setDraftAsOf] = useState(() => todayJst());
  const [asOf, setAsOf] = useState(() => todayJst());
  // 取得の結果には、取得した条件(種類・基準日)を付ける。条件が今の選択と違う結果は使わず、読み込み中として扱う
  const requestKey = `${kind}|${asOf}`;
  const [result, setResult] = useState<{ key: string; data: BalancesResponse | null; error: string } | null>(null);

  useEffect(() => {
    if (!canRead) return;
    let cancelled = false;
    apiFetch<BalancesResponse>(`/api/analytics/balances?asOf=${encodeURIComponent(asOf)}&kind=${kind}`, {
      defaultErrorMessage: "残高の取得に失敗しました",
    })
      .then((res) => {
        if (!cancelled) setResult({ key: requestKey, data: res, error: "" });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setResult({
          key: requestKey,
          data: null,
          error: err instanceof Error ? err.message : "残高の取得に失敗しました",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [canRead, asOf, kind, requestKey]);

  const current = result?.key === requestKey ? result : null;
  const data = current?.data ?? null;
  const error = current?.error ?? "";
  const loading = canRead && current === null;

  const table = useMemo(() => (data ? buildBalanceTable(data) : null), [data]);

  if (permsLoading) return <LoadingGate />;
  if (!canRead) {
    return (
      <AccessDeniedInline
        title="🔒 この画面を閲覧する権限がありません"
        description="管理者にお問い合わせください。"
      />
    );
  }

  const applyAsOf = () => {
    if (draftAsOf) setAsOf(draftAsOf);
  };

  const downloadCsv = () => {
    if (!table) return;
    const blob = new Blob([balanceCsv(table)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `balances_${kind}_${asOf}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="⚖️ 売掛・買掛の残高"
        description="基準日時点の得意先ごとの売掛残高と、仕入先ごとの買掛残高を経過日数の区分で確認します。"
      />

      <div className="flex flex-wrap items-end gap-4 rounded-lg bg-white p-4 shadow-sm">
        <label className="flex flex-col gap-1 text-sm text-slate-800">
          基準日
          <input
            type="date"
            className="rounded border border-slate-300 bg-white px-3 py-2 text-slate-900"
            value={draftAsOf}
            onChange={(e) => setDraftAsOf(e.target.value)}
          />
        </label>
        <Button variant="primary" onClick={applyAsOf}>
          表示
        </Button>
        <div role="group" aria-label="種類" className="flex gap-2">
          {(Object.keys(KIND_LABELS) as BalanceKind[]).map((k) => (
            <Button key={k} variant={kind === k ? "primary" : "secondary"} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {KIND_LABELS[k]}
            </Button>
          ))}
        </div>
        <Button variant="success" onClick={downloadCsv} disabled={!table}>
          CSVダウンロード
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      )}

      {loading && <p className="text-sm text-slate-700">読み込み中...</p>}

      {table && !loading && (
        <div className="space-y-2">
          <p className="text-sm text-slate-800">基準日: {data?.asOf}</p>
          <TableScroll minWidth={720}>
            <table className="w-full text-sm">
              <thead className="bg-slate-100 text-slate-800">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">{table.partnerHeader}</th>
                  {table.headers.map((h) => (
                    <th key={h} className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-800">
                {table.rows.length === 0 && (
                  <tr>
                    <td colSpan={table.headers.length + 1} className="px-3 py-4 text-center text-slate-700">
                      残高のある取引先はありません
                    </td>
                  </tr>
                )}
                {table.rows.map((row) => (
                  <tr key={row.partnerId}>
                    <td className="px-3 py-2 text-left">{row.partnerName || row.partnerId}</td>
                    {row.values.map((value, i) => (
                      <td key={i} className="px-3 py-2 text-right tabular-nums">
                        {formatAmount(value)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 font-semibold text-slate-900">
                <tr>
                  <td className="px-3 py-2 text-left">合計</td>
                  {table.totals.map((value, i) => (
                    <td key={i} className="px-3 py-2 text-right tabular-nums">
                      {formatAmount(value)}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </TableScroll>
          {data?.notes.map((note) => (
            <p key={note} className="text-sm text-slate-600">
              ※ {note}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
