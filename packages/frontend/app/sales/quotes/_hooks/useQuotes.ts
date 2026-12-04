import { useState, useCallback, useRef, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { usePermissionContext } from "../../../_shared/app/permission-context";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import { ApiListResponse } from "../../../_shared/api/response-types";
import {
  QuoteRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  UnitLookup,
  TaxCategoryLookup,
  ProjectLookup,
} from "../_types";
import { todayJst } from "shared/date/jst-date";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { sendWithIssuedPdf, bulkSendWithIssuedPdf } from "../../../_shared/report-pdf/issue-report-pdf";

const DUMMY_PRODUCTS: ProductMaster[] = [
  { id: "PROD-001", name: "スタンダードサーバープラン", price: 50000 },
  { id: "PROD-002", name: "プレミアムデータベース", price: 120000 },
  { id: "PROD-003", name: "クラウドストレージ 1TB", price: 15000 },
  { id: "PROD-004", name: "導入保守サポートマニュアル", price: 30000 },
];

interface RawUserRelation {
  departmentId?: string;
  department_id?: string;
}

interface RawUserRecord {
  id: string;
  name: string;
  employeeNumber: string;
  department?: string;
  relations?: RawUserRelation[];
}

interface DepartmentOption {
  id: string;
  name: string;
}

interface UseQuotesProps {
  canRead: boolean;
  permsLoading: boolean;
}

const NO_PARTNERS: PartnerMaster[] = [];
const NO_PRODUCTS: ProductMaster[] = [];
const NO_USERS: UserOption[] = [];
const NO_DEPARTMENTS: DepartmentOption[] = [];
const NO_UNITS: UnitLookup[] = [];
const NO_TAX_CATEGORIES: TaxCategoryLookup[] = [];
const NO_PROJECTS: ProjectLookup[] = [];
const NO_QUOTES: QuoteRecord[] = [];

const FALLBACK_PARTNERS: PartnerMaster[] = [
  { id: "CUSTOMER-001", name: "鈴木産業 株式会社", type: "CUSTOMER" },
  { id: "CUSTOMER-002", name: "マトリクスシステムズ 開発部", type: "CUSTOMER" },
  { id: "CUSTOMER-003", name: "合同会社 東海ロジスティクス", type: "CUSTOMER" },
];

// 得意先・兼用・見込み客(商談管理の対象)。BUG-067: 兼用を含める
const QUOTE_PARTNERS_KEY = "/api/partners?type=CUSTOMER&type=BOTH&type=PROSPECT";

function fetchQuotePartners(): Promise<PartnerMaster[]> {
  return fetchPartnersOfTypes<PartnerMaster>(["CUSTOMER", "BOTH", "PROSPECT"]).then((partnerList) =>
    partnerList.filter(
      (c) => !c.type || c.type === "CUSTOMER" || c.type === "BOTH" || c.type === "PROSPECT",
    ),
  );
}

function fetchSwr<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

// 読み込みの共通設定: マスタは MASTER(5分)。失敗は従来どおり console に出す
function masterOptions(label: string) {
  return {
    ...MASTER_SWR_OPTIONS,
    onError: (error: unknown) => console.error(`${label}の取得に失敗しました`, error),
  };
}

/** 見積一覧の URL(検索条件・ページ・件数・並び順)。SWR のキーを兼ねる */
function buildQuoteListUrl(
  filters: Record<string, string>,
  paginationEnabled: boolean,
  page: number,
  limit: number,
  sortKeys: { key: string; direction: "asc" | "desc" }[],
): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value && value !== "all") {
      params.append(key, value);
    }
  });
  if (paginationEnabled) {
    params.append("page", String(page));
    params.append("limit", String(limit));
  }
  if (sortKeys.length > 0) {
    params.append("sortBy", sortKeys.map((s) => s.key).join(","));
    params.append("sortOrder", sortKeys.map((s) => s.direction).join(","));
  }
  return `/api/quotes?${params.toString()}`;
}

export function useQuotes({ canRead, permsLoading }: UseQuotesProps) {
  const { paginationEnabled } = usePaginationSetting();
  // 一括送信の操作者(ログイン中のユーザーID)。読み込み前は undefined になり、送信から省かれる
  const { user: currentUser } = usePermissionContext();
  // 一覧の検索条件・ページ・件数。syncQuotes で更新し、その値の URL を SWR で読む(最初の syncQuotes まで読まない)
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
  const [isMailSending, setIsMailSending] = useState(false);

  // ヘッダクリックソート(追加要望D)。追加要望J-1-a(複合ソート): Shift+クリック(additive)で
  // 複数キーを追加できるよう、`_shared/hooks/use-paginated-list.ts`と同じ設計(キー配列)に合わせる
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

  // マスタ(MASTER の preset・5分)。権限の確認中・権限なしの間は読まない
  const masterEnabled = !(permsLoading || !canRead);
  const { data: partnerData, error: partnerError } = useSWR<PartnerMaster[]>(
    masterEnabled ? QUOTE_PARTNERS_KEY : null,
    fetchQuotePartners,
    masterOptions("取引先マスタ"),
  );
  // 取得に失敗した時は、従来どおり固定の取引先の選択肢を出す
  const partners = partnerData ?? (partnerError ? FALLBACK_PARTNERS : NO_PARTNERS);

  const { data: productData, error: productError } = useSWR<
    Array<Omit<ProductMaster, "price"> & { standardSalesPrice?: number }>
  >(masterEnabled ? "/api/products" : null, fetchSwr, masterOptions("品目マスタ"));
  // GET /api/products はstandardSalesPrice/standardPurchasePriceで返す
  // (products.repository.tsのPRODUCT_SELECT_COLUMNS参照。ProductMasterの`price`という
  // キーはbackendに存在しないため、ここで得意先向けの標準売価へ変換する)
  const products = useMemo<ProductMaster[]>(() => {
    if (productData) {
      return productData.map((p) => ({ ...p, price: p.standardSalesPrice ?? 0 }));
    }
    return productError ? DUMMY_PRODUCTS : NO_PRODUCTS;
  }, [productData, productError]);

  // ユーザー一覧と部署マスタは、両方そろった時に「部署名一覧」を統合して使う(以前の Promise.all と同じ)
  const { data: fetchedUsers } = useSWR<RawUserRecord[]>(
    masterEnabled ? "/api/users" : null,
    fetchSwr,
    masterOptions("ユーザーマスタ"),
  );
  const { data: fetchedDepts } = useSWR<DepartmentOption[]>(
    masterEnabled ? "/api/departments?status=active" : null,
    fetchSwr,
    masterOptions("部署マスタ"),
  );
  const departments = fetchedDepts ?? NO_DEPARTMENTS;
  const userMaster = useMemo<UserOption[]>(() => {
    if (!fetchedUsers || !fetchedDepts) return NO_USERS;
    return fetchedUsers.map((u) => {
      const deptNames = (u.relations || [])
        .map((r) => {
          if (!r.departmentId) return "全社共通";
          const foundDept = fetchedDepts.find((d) => d.id === r.departmentId);
          return foundDept ? foundDept.name : "";
        })
        .filter(Boolean);

      return {
        ...u,
        departments: deptNames.length > 0 ? deptNames : [u.department || ""],
      };
    });
  }, [fetchedUsers, fetchedDepts]);

  // Item4-b: 見積明細の単位・税区分選択肢。追加要望: プロジェクト選択肢(受注作成時にそのまま引き継ぐ)
  const { data: unitData } = useSWR<UnitLookup[]>(
    masterEnabled ? "/api/units" : null,
    fetchSwr,
    masterOptions("単位マスタ"),
  );
  const { data: taxCategoryData } = useSWR<TaxCategoryLookup[]>(
    masterEnabled ? "/api/tax-categories" : null,
    fetchSwr,
    masterOptions("税区分マスタ"),
  );
  const { data: projectData } = useSWR<ProjectLookup[]>(
    masterEnabled ? "/api/projects?status=active" : null,
    fetchSwr,
    masterOptions("プロジェクトマスタ"),
  );
  const units = unitData ?? NO_UNITS;
  const taxCategories = taxCategoryData ?? NO_TAX_CATEGORIES;
  const projects = projectData ?? NO_PROJECTS;

  const { mutate: mutateList } = useSWRConfig();
  // 一覧の読み込み(SWR)。キーは見積一覧の URL(検索条件・ページ・件数・並び順を含む)
  const listUrl = listQuery
    ? buildQuoteListUrl(listQuery.filters, paginationEnabled, listQuery.page, listQuery.limit, sortKeys)
    : null;
  const listKey = permsLoading || !canRead ? null : listUrl;
  const { data: listData } = useSWR<
    QuoteRecord[] | ApiListResponse<QuoteRecord>
  >(listKey, fetchSwr, {
    ...DOCUMENT_SWR_OPTIONS,
    // 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
    keepPreviousData: true,
    onError: (err) => console.error("見積一覧の取得に失敗しました", err),
  });
  const quotes = Array.isArray(listData)
    ? listData
    : (listData?.data ?? NO_QUOTES);
  const total = Array.isArray(listData)
    ? listData.length
    : (listData?.pagination?.total ?? 0);
  const totalPages =
    Array.isArray(listData) || !listData?.pagination ? 1 : listData.pagination.totalPages;

  // 読み込みの実行(従来の syncQuotes と同じ呼び出し規約)。
  // overrides 未指定時は現在のpage/limitを使うため、呼び出し元の既存コード(`syncQuotes(filters)`)は変更なしでページングに対応する。
  // 条件が変われば新しいキーを読み、同じ条件なら mutate で読み直す。
  const syncQuotes = useCallback(
    async (
      filters: Record<string, string>,
      overrides?: { page?: number; limit?: number },
    ) => {
      if (permsLoading || !canRead) return;
      lastFiltersRef.current = filters;
      const nextPage = overrides?.page ?? pageLimitRef.current.page;
      const nextLimit = overrides?.limit ?? pageLimitRef.current.limit;

      pageLimitRef.current = { page: nextPage, limit: nextLimit };
      const nextUrl = buildQuoteListUrl(filters, paginationEnabled, nextPage, nextLimit, sortKeys);
      // 前回と同じ読み込み(同じ条件の読み直し)なら mutate で読み直す。条件が変わった時は描画で新しいキーが読まれる
      const isReread = nextUrl === lastSyncedUrlRef.current;
      lastSyncedUrlRef.current = nextUrl;
      setListQuery({ filters, page: nextPage, limit: nextLimit });
      if (isReread) await mutateList(nextUrl, undefined, { revalidate: true });
    },
    [permsLoading, canRead, paginationEnabled, sortKeys, mutateList],
  );

  const setPage = useCallback(
    (nextPage: number) => {
      void syncQuotes(lastFiltersRef.current, { page: nextPage });
    },
    [syncQuotes],
  );

  const setLimit = useCallback(
    (nextLimit: number) => {
      void syncQuotes(lastFiltersRef.current, { limit: nextLimit, page: 1 });
    },
    [syncQuotes],
  );

  // CSVインポートロジック（※ダイアログ確認後に実行する想定）
  const handleImportCSV = async (file: File) => {
    setIsSubmitting(true);
    setError("");
    setMessage("");

    const formData = new FormData();
    formData.append("file", file);

    try {
      const data = await apiFetch<{ message?: string }>(
        "/api/quotes/bulk-register",
        {
          method: "POST",
          body: formData,
          defaultErrorMessage: "インポートに失敗しました",
        },
      );

      setMessage(data.message || "CSVインポートが完了しました");
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExportCSV = async () => {
    setMessage("⌛ CSVファイルを生成中...");
    try {
      const res = await fetch("/api/quotes/csv-download", {
        method: "GET",
        credentials: "include",
      });

      if (!res.ok) throw new Error("サーバー側でのCSV生成に失敗しました");

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);

      const link = document.createElement("a");
      link.href = url;
      link.setAttribute(
        "download",
        `quotes_export_${todayJst()}.csv`,
      );
      document.body.appendChild(link);
      link.click();

      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setMessage("📊 CSVファイルのダウンロードが完了しました");
    } catch (err) {
      console.error("CSVダウンロードエラー:", err);
      setError(
        err instanceof Error
          ? err.message
          : "CSVのダウンロード中にエラーが発生しました",
      );
    }
  };

  // Item4-e: DRAFT・未申請は直接削除、APPROVEDは削除承認申請となる(バックエンド側でステータスに応じて判定)
  const handleDeleteQuote = async (id: string) => {
    setIsSubmitting(true);
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/quotes/${id}/request-deletion`,
        {
          method: "POST",
          defaultErrorMessage: "削除処理に失敗しました",
        },
      );
      setMessage(data.message || "削除処理が完了しました");
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  // Item4-e: 下書き(DRAFT)の見積を承認申請する(承認機能OFF時はバックエンド側で直接確定される)
  const handleSubmitForApproval = async (
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) => {
    setIsSubmitting(true);
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/quotes/${id}/submit-for-approval`,
        {
          method: "POST",
          json: { applicantDepartmentSurrogateId: applicantDepartmentSurrogateId || null },
          defaultErrorMessage: "承認申請に失敗しました",
        },
      );
      setMessage(data.message || "承認を申請しました");
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBulkMailSend = async (selectedQuoteIds: string[]) => {
    setIsMailSending(true);
    setMessage("");
    setError("");

    try {
      const data = await bulkSendWithIssuedPdf("/api/quotes", selectedQuoteIds, (targetIds) =>
        apiFetch<{ message?: string }>(
        "/api/quotes/bulk-send-email",
        {
          method: "POST",
          json: { quoteIds: targetIds,
            fallbackOperatorId: currentUser?.id,
          },
          defaultErrorMessage: "一括送信リレーに失敗しました",
        },
      ),
      );

      setMessage(data.message || "一括送信を予約しました");
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsMailSending(false);
    }
  };

  const fetchSpecialPrice = async (
    custID: string,
    prodID: string,
    quantity: number,
  ): Promise<number | null> => {
    if (!custID || !prodID) return null;
    try {
      const data = await apiFetch<{ unitPrice?: number }[]>(
        `/api/product-prices?partnerId=${encodeURIComponent(custID)}&itemId=${encodeURIComponent(prodID)}&quantity=${quantity}`,
      );
      if (data && data.length > 0) {
        return data[0].unitPrice ?? null;
      }
    } catch (err) {
      console.error("得値の取得に失敗しました", err);
    }
    return null;
  };

  // 個別メール送信ハンドラーの追加
  const handleSingleMailSend = async (params: {
    quoteId: string;
    recipientEmail: string;
    recipientName?: string;
    department?: string;
    customMessage?: string;
  }) => {
    setIsMailSending(true);
    setMessage("");
    setError("");

    try {
      await sendWithIssuedPdf("/api/quotes", params.quoteId, () =>
        apiFetch(`/api/quotes/${params.quoteId}/send-email`, {
        method: "POST",
        json: params,
        defaultErrorMessage: "メール送信に失敗しました",
      }),
      );

      setMessage("📧 メールの送信を予約しました");
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsMailSending(false);
    }
  };

  return {
    quotes,
    sortBy: sortKeys[0]?.key ?? null,
    sortDirection: sortKeys[0]?.direction ?? "asc",
    sortKeys,
    setSort,
    paginationEnabled,
    page: listQuery?.page ?? 1,
    setPage,
    limit: listQuery?.limit ?? 50,
    setLimit,
    total,
    totalPages,
    partners,
    products,
    userMaster,
    departments,
    units,
    taxCategories,
    projects,
    message,
    setMessage,
    error,
    setError,
    isSubmitting,
    setIsSubmitting,
    isMailSending,
    syncQuotes,
    handleImportCSV,
    handleExportCSV,
    handleDeleteQuote,
    handleSubmitForApproval,
    handleBulkMailSend,
    handleSingleMailSend,
    fetchSpecialPrice,
  };
}
