"use client";

import { useState, useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../_shared/data/swr-presets";
import { useCsvDownload } from "../../_shared/hooks/use-csv-download";
import { ProgressResponse, ProgressRootKind, ProgressRow, ProgressStageKey } from "../_types";

const DEFAULT_LIMIT = 30;

const PROGRESS_LOOKUPS_KEY = "progress-lookups";
const NO_ROWS: ProgressRow[] = [];
const NO_PARTNERS: PartnerOption[] = [];
const NO_EMPLOYEES: EmployeeOption[] = [];

interface ProgressLookups {
  partners: PartnerOption[];
  employees: EmployeeOption[];
}

// 取引先マスタと社員マスタを同時に読む(どちらかが失敗したら両方とも取得できなかった扱いにする)
async function fetchProgressLookups(): Promise<ProgressLookups> {
  const [partnerList, userList] = await Promise.all([
    swrFetcher("/api/partners?status=all") as Promise<PartnerOption[]>,
    swrFetcher("/api/users") as Promise<(EmployeeOption & { isActive?: boolean })[]>,
  ]);
  return {
    partners: partnerList,
    employees: userList
      .filter((u) => u.isActive !== false && !!u.employeeNumber)
      .sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber)),
  };
}

export interface ProgressFilters {
  keyword: string;
  rootKind: ProgressRootKind | "";
  partnerName: string;
  // 担当者は社員マスタから選択した社員番号(完全一致)
  personEmployeeNumber: string;
  startDate: string;
  endDate: string;
  // 追加要望M-2: 複合検索(すべてAND)
  title: string;
  projectName: string;
  // 案件内のどの伝票番号(見積〜支払)にも部分一致
  docNumber: string;
  // 件名・取引先名・プロジェクト名・伝票番号を横断して部分一致
  q: string;
  // "true"なら見積から始まる案件のみ
  fromQuote: "" | "true";
}

const EMPTY_FILTERS: ProgressFilters = {
  keyword: "",
  rootKind: "",
  partnerName: "",
  personEmployeeNumber: "",
  startDate: "",
  endDate: "",
  title: "",
  projectName: "",
  docNumber: "",
  q: "",
  fromQuote: "",
};

interface UseProgressOptions {
  // ダッシュボード用: 担当者を社員番号の完全一致で固定する(画面の検索条件とは独立)
  fixedEmployeeNumber?: string;
  defaultLimit?: number;
  // 検索条件の選択肢(取引先・社員)を取得する(進捗確認画面のみtrue)
  withLookups?: boolean;
}

export interface PartnerOption {
  id: string;
  name: string;
}

export interface EmployeeOption {
  employeeNumber: string;
  name: string;
}

// Item12-1: 進捗一覧のデータ取得。D1読み取り行数節約のため常にサーバー側でページングする
// (PERF-12: 会社設定によるページ切り替えは廃止。一覧は常にページ送りする)
export function useProgress(enabled: boolean, options: UseProgressOptions = {}) {
  const { fixedEmployeeNumber, defaultLimit = DEFAULT_LIMIT, withLookups = false } = options;
  // 「続きを読む」で追加した分(進行中のみ表示)。先頭ページ(SWR)が読み直されたら空に戻す
  const [extra, setExtra] = useState<{ rows: ProgressRow[]; nextOffset: number | null } | null>(
    null,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  // 追加要望M-2-b: 既定は進行中のみ。オンにすると完了した案件も表示(従来のページング)
  const [showCompleted, setShowCompleted] = useState(false);

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(defaultLimit);
  // 入力中の値(検索ボタンを押すまで検索には反映しない)と、検索に使用中の値を分ける
  const [draft, setDraft] = useState<ProgressFilters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<ProgressFilters>(EMPTY_FILTERS);

  // 先頭ページの URL(SWR のキーを兼ねる)。検索(handleSearch/handleClear)の時も同じ URL を読み直す
  const makeFirstPageUrl = (filters: ProgressFilters, pageNo: number, pageSize: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value) params.set(key, value);
    }
    if (fixedEmployeeNumber) params.set("personEmployeeNumber", fixedEmployeeNumber);
    params.set("state", showCompleted ? "all" : "in_progress");
    params.set("pageSize", String(pageSize));
    if (showCompleted) params.set("page", String(pageNo));
    return `/api/progress?${params.toString()}`;
  };

  const buildParams = useCallback(() => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(applied)) {
      if (value) params.set(key, value);
    }
    if (fixedEmployeeNumber) params.set("personEmployeeNumber", fixedEmployeeNumber);
    params.set("state", showCompleted ? "all" : "in_progress");
    return params;
  }, [applied, fixedEmployeeNumber, showCompleted]);

  // 先頭ページの読み込み(SWR)。キーは検索条件・表示対象・件数・ページの URL。条件が変わると新しいキーを読む
  const { mutate: mutateSwr } = useSWRConfig();
  const firstPageKey = enabled ? makeFirstPageUrl(applied, page, limit) : null;
  const { data: firstPage, isValidating: loading } = useSWR<ProgressResponse>(
    firstPageKey,
    (url: string) => apiFetch<ProgressResponse>(url),
    {
      ...DOCUMENT_SWR_OPTIONS,
      // 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
      keepPreviousData: true,
      onSuccess: () => {
        setExtra(null);
        setError("");
      },
      onError: (err) => setError(err instanceof Error ? err.message : "進捗の取得に失敗しました"),
    },
  );
  const rows = extra ? [...(firstPage?.items ?? []), ...extra.rows] : (firstPage?.items ?? NO_ROWS);
  const total: number | null = firstPage ? firstPage.total : 0;
  // 進行中のみ表示(既定)では「続きの走査開始位置」。nullなら続きなし
  const nextOffset = extra ? extra.nextOffset : (firstPage?.nextOffset ?? null);

  // 読み直し(今の条件の先頭ページのキーを読み直す)。担当者の設定の後などに使う
  const load = useCallback(async () => {
    if (firstPageKey === null) return;
    await mutateSwr(firstPageKey, undefined, { revalidate: true });
  }, [firstPageKey, mutateSwr]);

  // 進行中のみ表示: 続き(走査の再開位置以降)を読み込んで一覧の末尾に追加する
  const loadMore = async () => {
    if (nextOffset === null) return;
    setLoadingMore(true);
    setError("");
    try {
      const params = buildParams();
      params.set("pageSize", String(limit));
      params.set("offset", String(nextOffset));
      const data = await apiFetch<ProgressResponse>(`/api/progress?${params.toString()}`);
      setExtra((prev) => ({
        rows: [...(prev?.rows ?? []), ...data.items],
        nextOffset: data.nextOffset,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "進捗の取得に失敗しました");
    } finally {
      setLoadingMore(false);
    }
  };

  // PERF-14: CSV のエラー(件数超過などのサーバーの案内文)を画面に出す
  const [csvError, setCsvError] = useState("");
  const { download: downloadCsv, downloading: csvDownloading } = useCsvDownload({
    fileNamePrefix: "progress",
    onError: setCsvError,
  });
  // 追加要望M-2-c: 現在の検索条件(表示中の検索結果)をCSV出力する
  const exportCsv = async () => {
    setCsvError("");
    await downloadCsv(`/api/progress/csv-download?${buildParams().toString()}`);
  };


  // 検索条件の選択肢: 取引先マスタ・社員マスタ(取得できなくても検索自体は継続する)
  // 取引先・社員は1つの key で同時に読む(以前の Promise.all と同じく、どちらかが失敗したら両方とも空にする)
  // 選択肢が取れない場合も、取引先名の手入力(部分一致)で検索できる
  const { data: lookups } = useSWR<ProgressLookups>(
    enabled && withLookups ? PROGRESS_LOOKUPS_KEY : null,
    fetchProgressLookups,
    MASTER_SWR_OPTIONS,
  );
  const partners = lookups?.partners ?? NO_PARTNERS;
  const employees = lookups?.employees ?? NO_EMPLOYEES;

  // 案件×工程の担当者の個別割当(employeeNumber=nullで解除)。保存後に一覧を再取得する
  const assign = async (
    rootKind: ProgressRootKind,
    rootId: string,
    stageKey: ProgressStageKey,
    employeeNumber: string | null,
  ) => {
    setError("");
    try {
      await apiFetch("/api/progress/case-assignment", {
        method: "PUT",
        json: { rootKind, rootId, stageKey, employeeNumber },
        defaultErrorMessage: "担当者の設定に失敗しました",
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "担当者の設定に失敗しました");
    }
  };

  const changeShowCompleted = (value: boolean) => {
    setShowCompleted(value);
    setPage(1);
  };

  const changeDraft = <K extends keyof ProgressFilters>(key: K, value: ProgressFilters[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  // 検索・クリアは、条件が同じでも一覧を読み直す(以前の useCallback 版と同じ)
  const handleSearch = () => {
    setPage(1);
    const nextApplied = {
      ...draft,
      keyword: draft.keyword.trim(),
      partnerName: draft.partnerName.trim(),
      title: draft.title.trim(),
      projectName: draft.projectName.trim(),
      docNumber: draft.docNumber.trim(),
      q: draft.q.trim(),
    };
    setApplied(nextApplied);
    if (enabled) void mutateSwr(makeFirstPageUrl(nextApplied, 1, limit), undefined, { revalidate: true });
  };

  const handleClear = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
    if (enabled) void mutateSwr(makeFirstPageUrl(EMPTY_FILTERS, 1, limit), undefined, { revalidate: true });
  };

  const changeLimit = (value: number) => {
    setLimit(value);
    setPage(1);
  };

  return {
    rows,
    total,
    totalPages: Math.max(1, Math.ceil((total ?? 0) / limit)),
    loading,
    loadingMore,
    hasMore: nextOffset !== null,
    loadMore,
    showCompleted,
    changeShowCompleted,
    exportCsv,
    csvDownloading,
    csvError,
    error,
    page,
    setPage,
    limit,
    changeLimit,
    draft,
    partners,
    employees,
    changeDraft,
    assign,
    handleSearch,
    handleClear,
    reload: load,
  };
}
