import { useState, useMemo } from "react";
import useSWR from "swr";
import { AuditLogRecord, ResourceOption } from "../_types/index";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";

interface AuditLogSearchBody {
  startDate: string;
  endDate: string;
  userId: string;
  resourceKey: string;
  action: string;
}

export function useAuditLogs() {

  // 画面の選択肢(MASTER: 5分キャッシュ)
  const {
    data: resourceData,
    error: resourcesError,
    mutate: mutateResources,
  } = useSWR<ResourceOption[]>(
    "/api/audit-logs/resources",
    (key: string) => swrFetcher(key) as Promise<ResourceOption[]>,
    masterSwrOptions("画面一覧"),
  );
  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "画面一覧", error: resourcesError, retry: mutateResources },
  ]);
  const resourceOptions = useMemo<ResourceOption[]>(
    () =>
      resourceData
        ? [{ key: "", label: "すべてのアプリケーション画面" }, ...resourceData]
        : [],
    [resourceData],
  );

  // 検索条件 State
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [userId, setUserId] = useState("");
  const [action, setAction] = useState("");
  const [resourceKey, setResourceKey] = useState("");

  // アプリケーション画面マスタの取得

  const {
    items: logs,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    loading,
    refetch,
    reset,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  } = usePaginatedList<AuditLogRecord, AuditLogSearchBody>(
    "/api/audit-logs/search",
    {
      method: "POST",
      autoFetch: false, // 画面を開いた直後には検索しない（明示的な検索ボタン押下時のみ）
      body: { startDate, endDate, userId, resourceKey, action },
    },
  );

  // 検索API実行（検索ボタン押下時のみ）
  const handleSearch = (e?: React.SyntheticEvent) => {
    if (e) e.preventDefault();
    void refetch();
  };

  // 条件クリア
  const handleClearFields = () => {
    setStartDate("");
    setEndDate("");
    setUserId("");
    setAction("");
    setResourceKey("");
    reset();
  };

  // CSVダウンロード(検索条件に一致する全件をBackendから直接取得。ページ制限の影響を受けない)
  // PERF-14: CSV のエラー(件数超過などのサーバーの案内文)を画面に出す
  const [csvError, setCsvError] = useState("");
  const { download: downloadCsv, downloading: csvDownloading } = useCsvDownload({
    fileNamePrefix: "audit_log",
    onError: setCsvError,
  });
  const handleDownloadCsvFile = async () => {
    // 0件の時は画面のボタンが押せない(BUG-037: 念のための確認のため、alert は出さない)
    if (total === 0) return;
    setCsvError("");
    const params = new URLSearchParams({
      startDate,
      endDate,
      userId,
      resourceKey,
      action,
    });
    await downloadCsv(`/api/audit-logs/csv-download?${params.toString()}`);
  };

  return {
    logs,
    resourceOptions,
    masterLoadFailures,
    loading,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    userId,
    setUserId,
    action,
    setAction,
    resourceKey,
    setResourceKey,
    handleSearch,
    handleClearFields,
    handleDownloadCsvFile,
    csvDownloading,
    csvError,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  };
}
