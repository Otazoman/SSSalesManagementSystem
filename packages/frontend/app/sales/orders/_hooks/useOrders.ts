import { useState, useCallback, useRef, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { csvDownloadUrl } from "../../../_shared/api/csv-download-url";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { usePermissionContext } from "../../../_shared/app/permission-context";
import { ApiListResponse } from "../../../_shared/api/response-types";
import {
  OrderRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  UnitLookup,
  TaxCategoryLookup,
  AccountLookup,
  ProjectLookup,
} from "../_types";
import { todayJst } from "shared/date/jst-date";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";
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

interface UseOrdersProps {
  canRead: boolean;
  permsLoading: boolean;
}

// Item7: quotes/_hooks/useQuotes.tsと同じ方針(ページング状態は呼び出し元がfiltersを都度渡す既存規約)
const NO_PARTNERS: PartnerMaster[] = [];
const NO_PRODUCTS: ProductMaster[] = [];
const NO_USERS: UserOption[] = [];
const NO_DEPARTMENTS: DepartmentOption[] = [];
const NO_UNITS: UnitLookup[] = [];
const NO_TAX_CATEGORIES: TaxCategoryLookup[] = [];
const NO_ACCOUNTS: AccountLookup[] = [];
const NO_PROJECTS: ProjectLookup[] = [];
const NO_ORDERS: OrderRecord[] = [];

// 取引先(BUG-067: 兼用(BOTH)を含める)
function fetchOrderPartners(): Promise<PartnerMaster[]> {
  return fetchPartnersOfTypes<PartnerMaster>(["CUSTOMER", "BOTH"]).then((data) => data.filter((c) => !c.type || c.type === "CUSTOMER" || c.type === "BOTH"));
}

function fetchSwr<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}


/** 受注一覧の URL(検索条件・ページ・件数・並び順)。SWR のキーを兼ねる */
function buildOrderListUrl(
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
  return `/api/sales-orders?${params.toString()}`;
}

export function useOrders({ canRead, permsLoading }: UseOrdersProps) {
  // 一括送信の操作者(ログイン中のユーザーID)。読み込み前は undefined になり、送信から省かれる
  const { user: currentUser } = usePermissionContext();
  // 一覧の検索条件・ページ・件数。syncOrders で更新し、その値の URL を SWR で読む(最初の syncOrders まで読まない)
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
  const [warning, setWarning] = useState("");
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
  const {
    data: partnerData,
    error: partnerError,
    mutate: mutatePartners,
  } = useSWR<PartnerMaster[]>(
    masterEnabled ? "/api/partners?type=CUSTOMER&type=BOTH" : null,
    fetchOrderPartners,
    masterSwrOptions("取引先マスタ"),
  );
  const partners = partnerData ?? NO_PARTNERS;

  const { data: productData, error: productError, mutate: mutateProducts } = useSWR<
    Array<Omit<ProductMaster, "price"> & { standardSalesPrice?: number }>
  >(masterEnabled ? "/api/products" : null, fetchSwr, masterSwrOptions("品目マスタ"));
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
  const { data: fetchedUsers, error: usersError, mutate: mutateUsers } = useSWR<RawUserRecord[]>(
    masterEnabled ? "/api/users" : null,
    fetchSwr,
    masterSwrOptions("ユーザーマスタ"),
  );
  const { data: fetchedDepts, error: deptsError, mutate: mutateDepts } = useSWR<DepartmentOption[]>(
    masterEnabled ? "/api/departments?status=active" : null,
    fetchSwr,
    masterSwrOptions("部署マスタ"),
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

  // 単位・税区分・勘定科目・プロジェクトの選択肢(それぞれ独立した key で読む)
  const { data: unitData, error: unitsError, mutate: mutateUnits } = useSWR<UnitLookup[]>(
    masterEnabled ? "/api/units" : null,
    fetchSwr,
    masterSwrOptions("単位マスタ"),
  );
  const { data: taxCategoryData, error: taxCategoriesError, mutate: mutateTaxCategories } = useSWR<TaxCategoryLookup[]>(
    masterEnabled ? "/api/tax-categories" : null,
    fetchSwr,
    masterSwrOptions("税区分マスタ"),
  );
  const { data: accountData, error: accountsError, mutate: mutateAccounts } = useSWR<AccountLookup[]>(
    masterEnabled ? "/api/accounts" : null,
    fetchSwr,
    masterSwrOptions("勘定科目マスタ"),
  );
  const { data: projectData, error: projectsError, mutate: mutateProjects } = useSWR<ProjectLookup[]>(
    masterEnabled ? "/api/projects?status=active" : null,
    fetchSwr,
    masterSwrOptions("プロジェクトマスタ"),
  );
  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "取引先マスタ", error: partnerError, retry: mutatePartners },
    { label: "品目マスタ", error: productError, retry: mutateProducts },
    { label: "ユーザーマスタ", error: usersError, retry: mutateUsers },
    { label: "部署マスタ", error: deptsError, retry: mutateDepts },
    { label: "単位マスタ", error: unitsError, retry: mutateUnits },
    { label: "税区分マスタ", error: taxCategoriesError, retry: mutateTaxCategories },
    { label: "勘定科目マスタ", error: accountsError, retry: mutateAccounts },
    { label: "プロジェクトマスタ", error: projectsError, retry: mutateProjects },
  ]);
  const units = unitData ?? NO_UNITS;
  const taxCategories = taxCategoryData ?? NO_TAX_CATEGORIES;
  const accounts = accountData ?? NO_ACCOUNTS;
  const projects = projectData ?? NO_PROJECTS;

  const { mutate: mutateList } = useSWRConfig();
  // 一覧の読み込み(SWR)。キーは一覧の URL(検索条件・ページ・件数・並び順を含む)
  const listUrl = listQuery
    ? buildOrderListUrl(listQuery.filters, listQuery.page, listQuery.limit, sortKeys)
    : null;
  const listKey = permsLoading || !canRead ? null : listUrl;
  const { data: listData } = useSWR<
    OrderRecord[] | ApiListResponse<OrderRecord>
  >(listKey, fetchSwr, {
    ...DOCUMENT_SWR_OPTIONS,
    // 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
    keepPreviousData: true,
    onError: (err) => console.error("受注一覧の取得に失敗しました", err),
  });
  const orders = Array.isArray(listData)
    ? listData
    : (listData?.data ?? NO_ORDERS);
  const total = Array.isArray(listData)
    ? listData.length
    : (listData?.pagination?.total ?? 0);
  const totalPages =
    Array.isArray(listData) || !listData?.pagination ? 1 : listData.pagination.totalPages;

  // 読み込みの実行(従来の syncOrders と同じ呼び出し規約)。
  // overrides 未指定時は現在のpage/limitを使うため、呼び出し元の既存コードは変更なしでページングに対応する。
  // 条件が変われば新しいキーを読み、同じ条件なら mutate で読み直す。
  const syncOrders = useCallback(
    async (
      filters: Record<string, string>,
      overrides?: { page?: number; limit?: number },
    ) => {
      if (permsLoading || !canRead) return;
      lastFiltersRef.current = filters;
      const nextPage = overrides?.page ?? pageLimitRef.current.page;
      const nextLimit = overrides?.limit ?? pageLimitRef.current.limit;

      pageLimitRef.current = { page: nextPage, limit: nextLimit };
      const nextUrl = buildOrderListUrl(filters, nextPage, nextLimit, sortKeys);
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
      void syncOrders(lastFiltersRef.current, { page: nextPage });
    },
    [syncOrders],
  );

  const setLimit = useCallback(
    (nextLimit: number) => {
      void syncOrders(lastFiltersRef.current, { limit: nextLimit, page: 1 });
    },
    [syncOrders],
  );

  const handleImportCSV = async (file: File) => {
    setIsSubmitting(true);
    setError("");
    setMessage("");

    const formData = new FormData();
    formData.append("file", file);

    try {
      const data = await apiFetch<{ message?: string; reservationPendingOrderIds?: string[] }>(
        "/api/sales-orders/bulk-register",
        {
          method: "POST",
          body: formData,
          defaultErrorMessage: "インポートに失敗しました",
        },
      );

      // TSK-016: 承認済みで取り込んだ受注は、取込では在庫を引き当てない(明細は引当不足として登録される)。
      // 続けて受注ごとに再引当を呼ぶ(1回の取込で全ての受注を引き当てると、D1 を使える回数の上限を超えるため)
      const pendingIds = data.reservationPendingOrderIds ?? [];
      const failedIds: string[] = [];
      for (const [index, id] of pendingIds.entries()) {
        setMessage(`⌛ 在庫を引き当てています(${index + 1}/${pendingIds.length}件)...`);
        try {
          await apiFetch(`/api/sales-orders/${encodeURIComponent(id)}/retry-backorder`, {
            method: "POST",
            defaultErrorMessage: "在庫の引き当てに失敗しました",
          });
        } catch {
          failedIds.push(id);
        }
      }

      setMessage(data.message || "CSVインポートが完了しました");
      if (failedIds.length > 0) {
        setError(
          `取込は完了しましたが、${failedIds.length}件の受注で在庫を引き当てられませんでした(引当不足として残っています。受注の画面の「再引当を試みる」で引き当て直せます): ${failedIds.slice(0, 5).join(", ")}${failedIds.length > 5 ? " ほか" : ""}`,
        );
      }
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
      // PERF-14: 適用中の検索条件(lastFiltersRef)で絞る。ページ・件数・並び順は付けない
      const res = await fetch(csvDownloadUrl("/api/sales-orders/csv-download", buildOrderListUrl(lastFiltersRef.current, null, 1, [])), {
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
      link.setAttribute("download", `sales_orders_export_${todayJst()}.csv`);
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

  const handleDeleteOrder = async (id: string) => {
    setIsSubmitting(true);
    try {
      const data = await apiFetch<{ message?: string }>(`/api/sales-orders/${id}/request-deletion`, {
        method: "POST",
        defaultErrorMessage: "削除処理に失敗しました",
      });
      setMessage(data.message || "削除処理が完了しました");
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  // Item7: 与信限度超過は警告のみ(ブロックしない)。data.warningがあれば警告バナーに表示する
  const handleSubmitForApproval = async (
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) => {
    setIsSubmitting(true);
    setWarning("");
    try {
      const data = await apiFetch<{ message?: string; warning?: string }>(
        `/api/sales-orders/${id}/submit-for-approval`,
        {
          method: "POST",
          json: { applicantDepartmentSurrogateId: applicantDepartmentSurrogateId || null },
          defaultErrorMessage: "承認申請に失敗しました",
        },
      );
      setMessage(data.message || "承認を申請しました");
      if (data.warning) setWarning(data.warning);
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  // Item7残課題2-5: バックオーダー(引当不足)の手動再引当
  const handleRetryBackorder = async (id: string) => {
    setIsSubmitting(true);
    setWarning("");
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/sales-orders/${id}/retry-backorder`,
        {
          method: "POST",
          defaultErrorMessage: "再引当に失敗しました",
        },
      );
      setMessage(data.message || "再引当処理を実行しました");
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBulkMailSend = async (selectedOrderIds: string[]) => {
    setIsMailSending(true);
    setMessage("");
    setError("");

    try {
      const data = await bulkSendWithIssuedPdf("/api/sales-orders", selectedOrderIds, (targetIds) =>
        apiFetch<{ message?: string }>("/api/sales-orders/bulk-send-email", {
        method: "POST",
        json: { orderIds: targetIds,  fallbackOperatorId: currentUser?.id },
        defaultErrorMessage: "一括送信リレーに失敗しました",
      }),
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
    partnerId: string,
    prodID: string,
    quantity: number,
  ): Promise<number | null> => {
    if (!partnerId || !prodID) return null;
    try {
      const data = await apiFetch<{ unitPrice?: number }[]>(
        `/api/product-prices?partnerId=${encodeURIComponent(partnerId)}&itemId=${encodeURIComponent(prodID)}&quantity=${quantity}`,
      );
      if (data && data.length > 0) {
        return data[0].unitPrice ?? null;
      }
    } catch (err) {
      console.error("得値の取得に失敗しました", err);
    }
    return null;
  };

  const handleSingleMailSend = async (params: {
    orderId: string;
    recipientEmail: string;
  }) => {
    setIsMailSending(true);
    setMessage("");
    setError("");

    try {
      await sendWithIssuedPdf("/api/sales-orders", params.orderId, () =>
        apiFetch(`/api/sales-orders/${params.orderId}/send-email`, {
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
    orders,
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
    products,
    userMaster,
    departments,
    units,
    taxCategories,
    accounts,
    projects,
    masterLoadFailures,
    message,
    setMessage,
    error,
    setError,
    warning,
    setWarning,
    isSubmitting,
    setIsSubmitting,
    isMailSending,
    syncOrders,
    handleImportCSV,
    handleExportCSV,
    handleDeleteOrder,
    handleSubmitForApproval,
    handleRetryBackorder,
    handleBulkMailSend,
    handleSingleMailSend,
    fetchSpecialPrice,
    /** 適用中の検索条件の一覧URL(条件に合う全件の選択に使う) */
    listUrl,
  };
}
