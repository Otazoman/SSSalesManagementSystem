"use client";

import { useRef, useState } from "react";
import useSWR from "swr";
import type { ExtractPreviewResponse } from "shared/analytics/extract";
import { todayJst } from "shared/date/jst-date";
import { MASTER_SWR_OPTIONS } from "../../_shared/data/swr-presets";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { ExtractSearchForm, type ExtractItemOption, type ExtractPartnerOption } from "./_components/ExtractSearchForm";
import { ExtractPreviewTable } from "./_components/ExtractPreviewTable";
import { buildExtractQuery, INITIAL_EXTRACT_FORM, type ExtractForm } from "./_lib/extract-query";

const NO_PARTNERS: ExtractPartnerOption[] = [];
const NO_ITEMS: ExtractItemOption[] = [];

export default function AnalyticsExtractPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();
  const [form, setForm] = useState<ExtractForm>(INITIAL_EXTRACT_FORM);
  const [result, setResult] = useState<ExtractPreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  // 条件を変えた・初期化した回数。抽出の応答が返る前に条件が変わったら、古い条件の結果は表示しない
  const formVersionRef = useRef(0);
  // CSV は表示中の結果と同じ条件でだけ出す(条件を変えたら結果を消すので、結果がある時は条件も同じ)
  const canDownloadCsv = result !== null && result.totalCount >= 1;

  const changeForm = (next: ExtractForm) => {
    formVersionRef.current += 1;
    setForm(next);
    setResult(null);
  };

  const clearConditions = () => {
    formVersionRef.current += 1;
    setForm(INITIAL_EXTRACT_FORM);
    setResult(null);
    setMessage("");
    setError("");
  };

  // 取引先・品目の選択肢(権限の確認が終わり、閲覧できる時だけ読む)。読み込みに失敗したら、画面のエラーに出す
  const optionsEnabled = !permsLoading && canRead;
  const { data: partnerData } = useSWR<ExtractPartnerOption[]>(
    optionsEnabled ? "/api/partners" : null,
    (url: string) => apiFetch<ExtractPartnerOption[]>(url, { defaultErrorMessage: "取引先の一覧を読み込めませんでした" }),
    {
      ...MASTER_SWR_OPTIONS,
      onError: (err: unknown) => setError(err instanceof Error ? err.message : "取引先の一覧を読み込めませんでした"),
    },
  );
  const { data: itemData } = useSWR<ExtractItemOption[]>(
    optionsEnabled ? "/api/products" : null,
    (url: string) => apiFetch<ExtractItemOption[]>(url, { defaultErrorMessage: "品目の一覧を読み込めませんでした" }),
    {
      ...MASTER_SWR_OPTIONS,
      onError: (err: unknown) => setError(err instanceof Error ? err.message : "品目の一覧を読み込めませんでした"),
    },
  );
  const partners = partnerData ?? NO_PARTNERS;
  const items = itemData ?? NO_ITEMS;

  if (permsLoading) return <LoadingGate />;
  if (!canRead) {
    return (
      <AccessDeniedInline
        title="🔒 この画面を閲覧する権限がありません"
        description="管理者にお問い合わせください。"
      />
    );
  }

  const handleExtract = async () => {
    const version = formVersionRef.current;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<ExtractPreviewResponse>(`/api/analytics/extract?${buildExtractQuery(form)}`, {
        defaultErrorMessage: "抽出に失敗しました",
      });
      if (version === formVersionRef.current) setResult(data);
    } catch (err) {
      if (version !== formVersionRef.current) return;
      setResult(null);
      setError(err instanceof Error ? err.message : "抽出に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  const handleCsvDownload = async () => {
    setBusy(true);
    setError("");
    setMessage("⌛ CSVファイルを生成中...");
    try {
      const res = await fetch(`/api/analytics/extract/csv-download?${buildExtractQuery(form)}`, {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? "CSVの生成に失敗しました");
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", `analytics_extract_${form.type}_${todayJst()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setMessage("📊 CSVファイルのダウンロードが完了しました");
    } catch (err) {
      setMessage("");
      setError(err instanceof Error ? err.message : "CSVのダウンロード中にエラーが発生しました");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader title="📑 伝票データの抽出" description="伝票の種類と条件を指定して、明細単位のデータを抽出し、CSVで出力します。" />

      <ExtractSearchForm
        form={form}
        onChange={changeForm}
        partners={partners}
        items={items}
        busy={busy}
        canDownloadCsv={canDownloadCsv}
        onExtract={handleExtract}
        onCsvDownload={handleCsvDownload}
        onClear={clearConditions}
      />

      <MessageBanner message={message} error={error} />

      <ExtractPreviewTable result={result} />
    </div>
  );
}
