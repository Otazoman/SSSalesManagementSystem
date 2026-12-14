"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { ANALYTICS_RESULT_SWR_OPTIONS } from "../_shared/use-analytics-query";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { Button } from "../../_shared/ui/Button";
import { TableScroll } from "../../_shared/ui/TableScroll";
import { todayJst } from "shared/date/jst-date";
import type { BalanceKind, BalancesResponse } from "shared/analytics/balances";
import { balanceCsv, buildBalanceTable, type BalanceBasis } from "./_lib/balances-table";

const KIND_LABELS: Record<BalanceKind, string> = {
  receivable: "売掛(得意先)",
  payable: "買掛(仕入先)",
};

const BASIS_LABELS: Record<BalanceBasis, string> = {
  due: "期日",
  sales: "売上日・仕入日",
};

function formatAmount(value: number): string {
  if (value === 0) return "-";
  return value.toLocaleString("ja-JP");
}

/** 残高を読む URL(基準日・種類)。「表示」で、読む URL が変わるかの判定にも使う */
function balancesKey(asOf: string, kind: BalanceKind): string {
  return `/api/analytics/balances?asOf=${encodeURIComponent(asOf)}&kind=${kind}`;
}

export default function AnalyticsBalancesPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();
  const [kind, setKind] = useState<BalanceKind>("receivable");
  // 経過の基準(期日 / 売上日・仕入日)。表の区分の列だけを切り替え、再取得はしない(応答に両方の区分が入る)
  const [basis, setBasis] = useState<BalanceBasis>("due");
  const [draftAsOf, setDraftAsOf] = useState(() => todayJst());
  const [asOf, setAsOf] = useState(() => todayJst());
  // 条件をクリアすると false になり、表示を止める。「表示」か種類の切替で再び true にして読む
  const [shown, setShown] = useState(true);
  // 読む URL(種類・基準日)。表示を止めている間・閲覧の権限が無い間は読まない(key を null にする)
  const requestKey = canRead && shown ? balancesKey(asOf, kind) : null;
  // 「表示」を押すたびに読む。基準日が変わった時は key が変わって SWR が読み、同じ時は applyAsOf で読み直す。
  const { data: balances, error: balancesError, isValidating, mutate: mutateBalances } = useSWR<BalancesResponse>(
    requestKey,
    (url: string) => apiFetch<BalancesResponse>(url, { defaultErrorMessage: "残高の取得に失敗しました" }),
    ANALYTICS_RESULT_SWR_OPTIONS,
  );
  // 読み込みの最中は、結果もエラーも出さない(従来は条件が変わると結果を隠して読み込み中を出していた)
  const loading = requestKey !== null && (isValidating || (balances === undefined && balancesError === undefined));
  const data = loading ? null : (balances ?? null);
  const error = !loading && balancesError ? (balancesError instanceof Error ? balancesError.message : "残高の取得に失敗しました") : "";

  const table = useMemo(() => (data ? buildBalanceTable(data, basis) : null), [data, basis]);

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
    const nextAsOf = draftAsOf || asOf;
    // 読む URL が今と同じなら key は変わらず SWR は読まないため、ここで読み直す。
    // 違う時(基準日が変わった時・条件をクリアの後)は、下の setAsOf・setShown で key が変わり、SWR が1回だけ読む
    if (requestKey !== null && balancesKey(nextAsOf, kind) === requestKey) void mutateBalances();
    setAsOf(nextAsOf);
    setShown(true);
  };

  const selectKind = (k: BalanceKind) => {
    setKind(k);
    setShown(true);
  };

  // すべての条件を初期値に戻し、表示中の結果を消す(再取得はしない)
  const clearConditions = () => {
    const today = todayJst();
    // 表示中の結果を捨てる(次の「表示」では、キャッシュを出さずに読み直す)
    void mutateBalances(undefined, { revalidate: false });
    setKind("receivable");
    setBasis("due");
    setDraftAsOf(today);
    setAsOf(today);
    setShown(false);
  };

  const downloadCsv = () => {
    if (!table || table.rows.length === 0) return;
    const blob = new Blob([balanceCsv(table)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `balances_${kind}_${basis}_${asOf}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="⚖️ 売掛・買掛の残高"
        description="基準日時点の得意先ごとの売掛残高と、仕入先ごとの買掛残高を、支払期日または売上日・仕入日からの経過日数の区分で確認します。"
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
            <Button key={k} variant={kind === k ? "primary" : "secondary"} aria-pressed={kind === k} onClick={() => selectKind(k)}>
              {KIND_LABELS[k]}
            </Button>
          ))}
        </div>
        <div role="group" aria-label="経過の基準" className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-800">経過の基準:</span>
          {(Object.keys(BASIS_LABELS) as BalanceBasis[]).map((b) => (
            <Button
              key={b}
              variant={basis === b ? "primary" : "secondary"}
              aria-pressed={basis === b}
              onClick={() => setBasis(b)}
            >
              {BASIS_LABELS[b]}
            </Button>
          ))}
        </div>
        <Button variant="secondary" onClick={clearConditions}>
          条件をクリア
        </Button>
        <Button variant="success" onClick={downloadCsv} disabled={!table || table.rows.length === 0}>
          CSVダウンロード
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      )}

      {!shown && <p className="text-sm text-slate-700">条件を指定して「表示」を押すか、種類を選んでください。</p>}

      {loading && <p className="text-sm text-slate-700">読み込み中...</p>}

      {table && !loading && (
        <div className="space-y-2">
          <p className="text-sm text-slate-800">基準日: {data?.asOf}</p>
          {basis === "due" && (
            <p className="text-sm text-slate-600">
              期日は、売掛は請求日を締め日とみなして請求日の月から、買掛は仕入日と締め日から、取引先の支払月・支払日で求めます。支払月・支払日が未設定の残は「期日未設定」に入ります。
            </p>
          )}
          <TableScroll minWidth={1200}>
            <table className="w-full text-sm">
              <thead className="bg-slate-100 text-slate-800">
                <tr>
                  <th className="min-w-[12rem] px-3 py-2 text-left font-semibold whitespace-nowrap">{table.partnerHeader}</th>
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
                    <td className="min-w-[12rem] px-3 py-2 text-left">{row.partnerName || row.partnerId}</td>
                    {row.values.map((value, i) => (
                      <td key={i} className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                        {formatAmount(value)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 font-semibold text-slate-900">
                <tr>
                  <td className="px-3 py-2 text-left whitespace-nowrap">合計</td>
                  {table.totals.map((value, i) => (
                    <td key={i} className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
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
