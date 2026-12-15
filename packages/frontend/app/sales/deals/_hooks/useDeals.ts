"use client";

import { useState, useCallback, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import { useCsvImport } from "../../../_shared/hooks/use-csv-import";
import {
  DEAL_PARTNER_TYPES,
  DealDetail,
  DealFilters,
  DealSummary,
  EMPTY_FILTERS,
  EmployeeOption,
  OpenTask,
  PartnerOption,
} from "../_types";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

const BASE = "/api/sales-deals";

const DEAL_LOOKUPS_KEY = "deals-lookups";
const NO_ROWS: DealSummary[] = [];
const NO_TASKS: OpenTask[] = [];
const NO_PARTNERS: PartnerOption[] = [];
const NO_EMPLOYEES: EmployeeOption[] = [];

interface DealLookups {
  partners: PartnerOption[];
  employees: EmployeeOption[];
}

// 取引先と社員を同時に読む(以前の Promise.all と同じく、どちらかが失敗したら両方とも取得できなかった扱い)
async function fetchDealLookups(): Promise<DealLookups> {
  const [partnerList, userList] = await Promise.all([
    apiFetch<PartnerOption[]>("/api/partners?status=active"),
    apiFetch<(EmployeeOption & { isActive?: boolean })[]>("/api/users"),
  ]);
  return {
    partners: partnerList.filter((p) => !p.type || DEAL_PARTNER_TYPES.includes(p.type)),
    employees: userList
      .filter((u) => u.isActive !== false && !!u.employeeNumber)
      .sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber)),
  };
}

const buildQuery = (filters: DealFilters) => {
  const params = new URLSearchParams();
  if (filters.partnerId) params.set("partnerId", filters.partnerId);
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.keyword) params.set("keyword", filters.keyword);
  if (filters.startDate) params.set("startDate", filters.startDate);
  if (filters.endDate) params.set("endDate", filters.endDate);
  if (filters.openTasks) params.set("openTasks", "true");
  if (filters.groupId) params.set("groupId", filters.groupId);
  return params.toString();
};

// 商談一覧・検索・削除・CSV出力と、未完了タスク一覧(完了の切替)
export function useDeals(enabled: boolean) {
  // 取引先(見込み客・顧客)と社員の選択肢(MASTER の preset・5分)。1つの key で同時に読む
  // (どちらかが失敗したら両方とも空。一覧の表示自体は継続する)
  const {
    data: lookups,
    error: lookupsError,
    mutate: mutateLookups,
  } = useSWR<DealLookups>(enabled ? DEAL_LOOKUPS_KEY : null, fetchDealLookups, MASTER_SWR_OPTIONS);
  // 取引先と社員は1つの取得で読むため、失敗時は両方を通知する
  const masterLoadFailures = useMasterLoadErrors([
    { label: "取引先マスタ", error: lookupsError, retry: mutateLookups },
    { label: "ユーザーマスタ", error: lookupsError, retry: mutateLookups },
  ]);
  const partners = lookups?.partners ?? NO_PARTNERS;
  const employees = lookups?.employees ?? NO_EMPLOYEES;
  const [draft, setDraft] = useState<DealFilters>(EMPTY_FILTERS);
  // BUG-031: 他の一覧と同じく、条件を入力するとすぐ絞り込む(入力のたびに検索しないよう、少し待つ)
  const debouncedDraft = useDebouncedValue(draft);
  const applied = useMemo(
    () => ({ ...debouncedDraft, keyword: debouncedDraft.keyword.trim() }),
    [debouncedDraft],
  );
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // BUG-032: 一覧は常にページ分割する(PERF-12: 会社設定による切り替えは廃止)(他の一覧と同じ)
  const [page, setPage] = useState(1);
  const [limit, setLimitState] = useState(50);

  // 一覧(SWR)。キーは検索条件・ページ・件数の URL。未完了タスクは検索した取引先の URL で別に読む
  const listParams = new URLSearchParams(buildQuery(applied));
  listParams.set("page", String(page));
  listParams.set("limit", String(limit));
  const listQueryString = listParams.toString();
  const listKey = enabled ? `${BASE}${listQueryString ? `?${listQueryString}` : ""}` : null;
  // 次回までのタスクも、検索した取引先のタスクのみに絞り込む
  const taskQuery = applied.partnerId ? `?${new URLSearchParams({ partnerId: applied.partnerId })}` : "";
  const taskKey = enabled ? `${BASE}/tasks${taskQuery}` : null;
  const { mutate: mutateSwr } = useSWRConfig();
  const { data: listData, isValidating: listValidating } = useSWR<
    DealSummary[] | { data: DealSummary[]; pagination: { total: number; totalPages: number } }
  >(listKey, (url: string) => swrFetcher(url) as Promise<DealSummary[] | { data: DealSummary[]; pagination: { total: number; totalPages: number } }>, {
    ...DOCUMENT_SWR_OPTIONS,
    // 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
    keepPreviousData: true,
    onError: (err) => setError(err instanceof Error ? err.message : "商談の取得に失敗しました"),
  });
  const { data: taskData, isValidating: taskValidating } = useSWR<OpenTask[]>(
    taskKey,
    (url: string) => swrFetcher(url) as Promise<OpenTask[]>,
    {
      ...DOCUMENT_SWR_OPTIONS,
      keepPreviousData: true,
      onError: (err) => setError(err instanceof Error ? err.message : "商談の取得に失敗しました"),
    },
  );
  const rows = Array.isArray(listData) ? listData : (listData?.data ?? NO_ROWS);
  const total = Array.isArray(listData) ? listData.length : (listData?.pagination?.total ?? 0);
  const totalPages =
    Array.isArray(listData) || !listData?.pagination ? 1 : listData.pagination.totalPages;
  const openTasks = taskData ?? NO_TASKS;
  const loading = listValidating || taskValidating;

  // 読み込みの実行(一覧と未完了タスクを読み直す)。保存・取込の後などに使う
  const load = useCallback(async () => {
    await Promise.all([
      ...(listKey !== null ? [mutateSwr(listKey, undefined, { revalidate: true })] : []),
      ...(taskKey !== null ? [mutateSwr(taskKey, undefined, { revalidate: true })] : []),
    ]);
  }, [listKey, taskKey, mutateSwr]);

  const setLimit = (next: number) => {
    setLimitState(next);
    setPage(1);
  };



  // 一覧の「プレビュー」(右側に読み取り専用で表示する確認パネル)。開く操作で詳細を取得する
  const [previewDeal, setPreviewDeal] = useState<DealDetail | null>(null);
  const openPreview = async (id: string) => {
    setError("");
    try {
      setPreviewDeal(await apiFetch<DealDetail>(`${BASE}/${id}`, { defaultErrorMessage: "商談の詳細の取得に失敗しました" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "商談の詳細の取得に失敗しました");
    }
  };

  // CSV出力。取込の書き込み上限に収まる先頭の商談のみを出力した場合は、件数の差(レスポンスヘッダー)で警告する
  const [downloading, setDownloading] = useState(false);
  const [warning, setWarning] = useState("");

  // CSV一括取込。不正な行の一覧は複数行のメッセージになるため、通常のエラーとは別に保持して整形表示する
  const [importError, setImportError] = useState("");
  const { importCsv, importing } = useCsvImport({
    onSuccess: load,
    onMessage: setMessage,
    onError: setImportError,
  });
  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError("");
    setError("");
    setMessage("");
    await importCsv(`${BASE}/bulk-register`, e);
  };

  // 条件を変えたら1ページ目から表示する
  const changeDraft = <K extends keyof DealFilters>(key: K, value: DealFilters[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };

  const handleClear = () => {
    setDraft(EMPTY_FILTERS);
    setPage(1);
  };

  const handleDownloadCsv = async () => {
    const query = buildQuery(applied);
    setError("");
    setWarning("");
    setDownloading(true);
    try {
      const res = await fetch(`${BASE}/csv-download${query ? `?${query}` : ""}`, { credentials: "include" });
      if (!res.ok) throw new Error("CSVのダウンロードに失敗しました");
      const blob = await res.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = `deals_${Date.now()}.csv`;
      a.click();
      window.URL.revokeObjectURL(objectUrl);

      const total = Number(res.headers.get("X-Deals-Export-Total"));
      const included = Number(res.headers.get("X-Deals-Export-Included"));
      if (total > 0 && included > 0 && included < total) {
        setWarning(
          `検索条件に一致した${total}件のうち、CSVインポートで1回に取り込める範囲の先頭${included}件のみ出力しました。` +
            "残りは、商談日などの検索条件を絞り込んで分けて出力してください。",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSVのダウンロードに失敗しました");
    } finally {
      setDownloading(false);
    }
  };

  const removeDeal = async (id: string) => {
    setError("");
    setMessage("");
    try {
      await apiFetch(`${BASE}/${id}`, { method: "DELETE", defaultErrorMessage: "商談の削除に失敗しました" });
      setMessage("商談を削除しました");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "商談の削除に失敗しました");
    }
  };

  // 次回までのタスクの完了/未完了の切替
  const setTaskDone = async (dealId: string, taskId: string, isDone: boolean) => {
    setError("");
    try {
      await apiFetch(`${BASE}/${dealId}/tasks/${taskId}/done`, {
        method: "PUT",
        json: { isDone },
        defaultErrorMessage: "タスクの更新に失敗しました",
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "タスクの更新に失敗しました");
    }
  };

  return {
    masterLoadFailures,
    rows,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    openTasks,
    isPartnerFiltered: !!applied.partnerId,
    partners,
    employees,
    draft,
    changeDraft,
    handleClear,
    loading,
    error,
    setError,
    message,
    setMessage,
    previewDeal,
    openPreview,
    closePreview: () => setPreviewDeal(null),
    downloading,
    warning,
    handleDownloadCsv,
    importing,
    importError,
    clearImportError: () => setImportError(""),
    handleImportCsv,
    removeDeal,
    setTaskDone,
    reload: load,
  };
}
