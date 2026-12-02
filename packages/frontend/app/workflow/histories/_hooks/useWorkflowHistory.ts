import { useState, useCallback } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { WorkflowHistoryTask, SearchFilters } from "../_types";

const NO_HISTORIES: WorkflowHistoryTask[] = [];

function fetchHistoryPage(url: string): Promise<HistoryPageResponse> {
  return swrFetcher(url) as Promise<HistoryPageResponse>;
}

interface UseWorkflowHistoryProps {
  userId: string | undefined;
  canRead: boolean;
  loadingPermissions: boolean;
}

interface HistoryCounts {
  approved: number;
  remanded: number;
  pending: number;
  canceled: number;
}

interface HistoryPageResponse {
  data: WorkflowHistoryTask[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  isAdmin?: boolean;
  counts?: HistoryCounts;
}

const initialFilters: SearchFilters = {
  startDate: "",
  endDate: "",
  applicantId: "",
  targetName: "",
  requestType: "",
  status: "ACTIVE_TASKS", // 💡 "PENDING" と "REMANDED" を合わせた状態名として定義
};

const initialCounts: HistoryCounts = {
  approved: 0,
  remanded: 0,
  pending: 0,
  canceled: 0,
};

// Item5後の実機検証を受け、件数集計(タブごとのバッジ)と「要対応(ACTIVE_TASKS)」タブの
// targetIdごとの重複排除ロジックをbackend(WorkflowTasksService.getHistoryPage)へ移管した。
// 以前はここで全件取得してクライアント側で絞り込み・集計していたが、ページングと両立しない
// 設計だったため、ページング対応のGET /api/workflow-tasks/history(page/limit指定)を
// 使う形に書き換えている。
export function useWorkflowHistory({
  userId,
  canRead,
  loadingPermissions,
}: UseWorkflowHistoryProps) {
  const [filters, setFilters] = useState<SearchFilters>(initialFilters);

  const [page, setPageState] = useState(1);
  const [limit, setLimitState] = useState(50);

  // 検索条件・ページ・件数の組みがキー。条件が変わると SWR が読み込む(以前の effect と同じタイミング)
  const requestKey =
    loadingPermissions || !canRead || !userId
      ? null
      : (() => {
          const params = new URLSearchParams();
          params.append("userId", userId);
          if (filters.applicantId) params.append("applicantId", filters.applicantId);
          if (filters.startDate) params.append("startDate", filters.startDate);
          if (filters.endDate) params.append("endDate", filters.endDate);
          if (filters.targetName) params.append("targetName", filters.targetName);
          if (filters.requestType) params.append("requestType", filters.requestType);
          // 💡 以前は"ACTIVE_TASKS"/"all"の間はstatusを送らずクライアント側で絞り込んでいたが、
          // backend側で全タブ値を解釈するようになったため常に送る
          if (filters.status) params.append("status", filters.status);

          // PERF-02: 申請履歴は、会社設定のページングの有無にかかわらず常にページ単位(既定50件。API の上限も50件)で
          // 取得し、ページ送りを出す。以前はページングが無効の時に500件まで1回で取得していたが、件数に比例して
          // 重くなり、無料プランの CPU 時間の上限を超えていた。会社設定を読み終えるのを待たないため、
          // 画面を開いた時の取得も1回で済む(以前は読み込みの前後で2回取得していた)
          params.append("page", String(page));
          params.append("limit", String(limit));
          return `/api/workflow-tasks/history?${params.toString()}`;
        })();

  // 読み込み結果(DOCUMENT の preset)。失敗した時は前の結果を残し、console にだけ出す(以前と同じ)
  const { data, isValidating, mutate } = useSWR<HistoryPageResponse>(requestKey, fetchHistoryPage, {
    ...DOCUMENT_SWR_OPTIONS,
    keepPreviousData: true,
    onError: (err) => console.error("履歴データの取得に失敗しました", err),
  });
  const histories = data?.data ?? NO_HISTORIES;
  const isAdmin = data?.isAdmin || false;
  const total = data?.pagination?.total ?? 0;
  const totalPages = data?.pagination?.totalPages ?? 1;
  const counts = data?.counts || initialCounts;
  const loadingData = isValidating;

  // 同じ条件を読み直す(取下げ後など)。ページ・件数を変えた時は、キーが変わるため SWR が読み込む
  const fetchWorkflowHistory = useCallback(
    async (overrides?: { page?: number; limit?: number }) => {
      if (overrides?.page !== undefined) setPageState(overrides.page);
      if (overrides?.limit !== undefined) setLimitState(overrides.limit);
      if (overrides === undefined) await mutate();
    },
    [mutate],
  );

  const setPage = useCallback((nextPage: number) => {
    setPageState(nextPage);
  }, []);

  const setLimit = useCallback((nextLimit: number) => {
    setLimitState(nextLimit);
    setPageState(1);
  }, []);

  const handleClearFilters = useCallback(() => {
    setFilters(initialFilters);
  }, []);

  const handleCancelRequest = useCallback(
    async (targetId: string, logId: string) => {
      try {
        await apiFetch("/api/workflow-tasks/cancel", {
          method: "POST",
          json: { targetId, logId, userId },
          defaultErrorMessage: "取下げに失敗しました",
        });

        await fetchWorkflowHistory();
      } catch (err) {
        console.error("取下げエラー:", err);
        throw err;
      }
    },
    [userId, fetchWorkflowHistory],
  );

  return {
    histories,
    loadingData,
    isAdmin,
    filters,
    setFilters,
    counts,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    handleClearFilters,
    handleCancelRequest,
    refetch: fetchWorkflowHistory,
  };
}
