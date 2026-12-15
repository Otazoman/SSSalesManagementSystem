import { useState, useCallback, useRef } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { ApiListResponse } from "../../../_shared/api/response-types";
import { BillingRecord, PartnerMaster, TaxCategoryLookup } from "../_types";
import { todayJst } from "shared/date/jst-date";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";
import useSWR, { useSWRConfig } from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { csvDownloadUrl } from "../../../_shared/api/csv-download-url";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

// 取引先(兼用を含む)は受注・売上と同じキーにして、キャッシュを共有する
const BILLING_PARTNERS_KEY = "/api/partners?type=CUSTOMER&type=BOTH";
const NO_BILLINGS: BillingRecord[] = [];
const NO_PARTNERS: PartnerMaster[] = [];
const NO_TAX_CATEGORIES: TaxCategoryLookup[] = [];

// BUG-067: 兼用(BOTH)の取引先も選べるようにする
async function fetchBillingPartners(): Promise<PartnerMaster[]> {
  const data = await fetchPartnersOfTypes<PartnerMaster>(["CUSTOMER", "BOTH"]);
  return data.filter((p) => !p.type || p.type === "CUSTOMER" || p.type === "BOTH");
}

function fetchTaxCategoryLookups(url: string): Promise<TaxCategoryLookup[]> {
  return swrFetcher(url) as Promise<TaxCategoryLookup[]>;
}

/** 請求一覧の URL(検索条件・ページ・件数・並び順)。SWR のキーを兼ねる */
function buildBillingListUrl(
  filters: Record<string, string>,
  page: number | null,
  limit: number,
  sortKeys: { key: string; direction: "asc" | "desc" }[],
): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value && value !== "all") {
      params.append(key, value);
    }
  });
  // PERF-12: page が null の時は page/limit を付けない(CSV の URL 用)
  if (page !== null) {
    params.append("page", String(page));
    params.append("limit", String(limit));
  }
  if (sortKeys.length > 0) {
    params.append("sortBy", sortKeys.map((s) => s.key).join(","));
    params.append("sortOrder", sortKeys.map((s) => s.direction).join(","));
  }
  return `/api/sales-billing?${params.toString()}`;
}

interface UseBillingProps {
  canRead: boolean;
  permsLoading: boolean;
}

// Item8 Phase4: sales/invoices/_hooks/useSalesInvoices.tsと同じ構成(一覧+マスタ取得+CSV入出力)
export function useBilling({ canRead, permsLoading }: UseBillingProps) {
  // 一覧の検索条件・ページ・件数。syncBillings で更新し、その値の URL を SWR で読む(最初の syncBillings まで読まない)
  const [listQuery, setListQuery] = useState<{
    filters: Record<string, string>;
    page: number;
    limit: number;
  } | null>(null);
  const lastFiltersRef = useRef<Record<string, string>>({});
  const pageLimitRef = useRef({ page: 1, limit: 50 });
  // 最後に読み込みを指示した URL(同じ URL の時だけ mutate で読み直す)
  const lastSyncedUrlRef = useRef<string | null>(null);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [sortKeys, setSortKeys] = useState<{ key: string; direction: "asc" | "desc" }[]>([]);
  const setSort = useCallback((key: string, additive = false) => {
    setSortKeys((prev) => {
      if (additive) {
        const index = prev.findIndex((s) => s.key === key);
        if (index === -1) return [...prev, { key, direction: "asc" }];
        return prev.map((s, i) =>
          i === index ? { key, direction: s.direction === "asc" ? "desc" : "asc" } : s,
        );
      }
      const isOnlyKey = prev.length === 1 && prev[0].key === key;
      return isOnlyKey
        ? [{ key, direction: prev[0].direction === "asc" ? "desc" : "asc" }]
        : [{ key, direction: "asc" }];
    });
  }, []);

  // 取引先・税区分のマスタ(MASTER の preset・5分)。失敗した時は console に出し、空のまま
  const lookupsEnabled = !(permsLoading || !canRead);
  const { data: partnerData, error: partnerError, mutate: mutatePartners } = useSWR<PartnerMaster[]>(
    lookupsEnabled ? BILLING_PARTNERS_KEY : null,
    fetchBillingPartners,
    {
      ...MASTER_SWR_OPTIONS,
      onError: (err) => console.error("取引先マスタの取得に失敗しました", err),
    },
  );
  const partners = partnerData ?? NO_PARTNERS;
  // K-4-3: 完全手動入力の明細行の税区分選択肢用
  const { data: taxCategoryData, error: taxCategoryError, mutate: mutateTaxCategories } = useSWR<TaxCategoryLookup[]>(
    lookupsEnabled ? "/api/tax-categories" : null,
    fetchTaxCategoryLookups,
    {
      ...MASTER_SWR_OPTIONS,
      onError: (err) => console.error("税区分マスタの取得に失敗しました", err),
    },
  );
  const taxCategories = taxCategoryData ?? NO_TAX_CATEGORIES;
  const masterLoadFailures = useMasterLoadErrors([
    { label: "取引先マスタ", error: partnerError, retry: mutatePartners },
    { label: "税区分マスタ", error: taxCategoryError, retry: mutateTaxCategories },
  ]);

  const { mutate: mutateList } = useSWRConfig();
  // 一覧の読み込み(SWR)。キーは一覧の URL(検索条件・ページ・件数・並び順を含む)
  const listUrl = listQuery
    ? buildBillingListUrl(listQuery.filters, listQuery.page, listQuery.limit, sortKeys)
    : null;
  const listKey = permsLoading || !canRead ? null : listUrl;
  const { data: listData } = useSWR<
    BillingRecord[] | ApiListResponse<BillingRecord>
  >(listKey, (url: string) => swrFetcher(url) as Promise<BillingRecord[] | ApiListResponse<BillingRecord>>, {
    ...DOCUMENT_SWR_OPTIONS,
    // 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
    keepPreviousData: true,
    onError: (err) => console.error("請求一覧の取得に失敗しました", err),
  });
  const billings = Array.isArray(listData) ? listData : (listData?.data ?? NO_BILLINGS);
  const total = Array.isArray(listData) ? listData.length : (listData?.pagination?.total ?? 0);
  const totalPages =
    Array.isArray(listData) || !listData?.pagination ? 1 : listData.pagination.totalPages;

  // 読み込みの実行(従来の syncBillings と同じ呼び出し規約)。
  // overrides 未指定時は現在のpage/limitを使う。条件が変われば新しいキーを読み、同じ条件なら mutate で読み直す。
  const syncBillings = useCallback(
    async (filters: Record<string, string>, overrides?: { page?: number; limit?: number }) => {
      if (permsLoading || !canRead) return;
      lastFiltersRef.current = filters;
      const nextPage = overrides?.page ?? pageLimitRef.current.page;
      const nextLimit = overrides?.limit ?? pageLimitRef.current.limit;

      pageLimitRef.current = { page: nextPage, limit: nextLimit };
      const nextUrl = buildBillingListUrl(filters, nextPage, nextLimit, sortKeys);
      // 前回と同じ読み込み(同じ条件の読み直し)なら mutate で読み直す。条件が変わった時は描画で新しいキーが読まれる
      const isReread = nextUrl === lastSyncedUrlRef.current;
      lastSyncedUrlRef.current = nextUrl;
      setListQuery({ filters, page: nextPage, limit: nextLimit });
      if (isReread) await mutateList(nextUrl, undefined, { revalidate: true });
    },
    [permsLoading, canRead, sortKeys, mutateList],
  );

  const setPage = useCallback(
    (nextPage: number) => {
      void syncBillings(lastFiltersRef.current, { page: nextPage });
    },
    [syncBillings],
  );

  const setLimit = useCallback(
    (nextLimit: number) => {
      void syncBillings(lastFiltersRef.current, { limit: nextLimit, page: 1 });
    },
    [syncBillings],
  );

  const handleExportCSV = async () => {
    setMessage("⌛ CSVファイルを生成中...");
    try {
      // PERF-14: 適用中の検索条件(lastFiltersRef)で絞る。ページ・件数・並び順は付けない
      const res = await fetch(csvDownloadUrl("/api/sales-billing/csv-download", buildBillingListUrl(lastFiltersRef.current, null, 1, [])), {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) {
        // PERF-14: サーバーの案内文(件数超過など)をそのまま表示する
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? "サーバー側でのCSV生成に失敗しました");
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", `billing_export_${todayJst()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setMessage("📊 CSVファイルのダウンロードが完了しました");
    } catch (err) {
      console.error("CSVダウンロードエラー:", err);
      setError(err instanceof Error ? err.message : "CSVのダウンロード中にエラーが発生しました");
    }
  };

  // BUG-060: 入金消込・支払消込のCSV取込にも使うため、取込先を指定できるようにする(省略時は従来の取込先)
  const handleImportCSV = async (file: File, url = "/api/sales-billing/bulk-register") => {
    setIsSubmitting(true);
    setError("");
    setMessage("");

    const formData = new FormData();
    formData.append("file", file);

    try {
      const data = await apiFetch<{ message?: string }>(url, {
        method: "POST",
        body: formData,
        defaultErrorMessage: "インポートに失敗しました",
      });
      setMessage(data.message || "CSVインポートが完了しました");
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    /** 適用中の検索条件の一覧URL(条件に合う全件の選択に使う) */
    listUrl,
    masterLoadFailures,
    billings,
    sortBy: sortKeys[0]?.key ?? null,
    sortDirection: sortKeys[0]?.direction ?? "asc",
    sortKeys,
    setSort,
    page: listQuery?.page ?? 1,
    setPage,
    limit: listQuery?.limit ?? 50,
    setLimit,
    total,
    totalPages,
    partners,
    taxCategories,
    message,
    setMessage,
    error,
    setError,
    isSubmitting,
    setIsSubmitting,
    syncBillings,
    handleExportCSV,
    handleImportCSV,
  };
}
