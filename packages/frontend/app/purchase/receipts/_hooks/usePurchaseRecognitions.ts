import { useState, useCallback, useRef, useMemo } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import { ApiListResponse } from "../../../_shared/api/response-types";
import {
  PurchaseRecognitionRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  UnitLookup,
  TaxCategoryLookup,
  AccountLookup,
  ProjectLookup,
} from "../_types";
import { todayJst } from "../../../_shared/jst-date";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";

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

interface UsePurchaseRecognitionsProps {
  canRead: boolean;
  permsLoading: boolean;
}

const NONE: never[] = [];

function fetchMaster<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

function masterOptions(label: string) {
  return {
    ...MASTER_SWR_OPTIONS,
    onError: (error: unknown) => console.error(`${label}マスタの取得に失敗しました`, error),
  };
}

// Item10: sales/invoices/_hooks/useSalesInvoices.tsと同じ構成(メール送信・特殊ダミーデータ生成は対象外)
export function usePurchaseRecognitions({ canRead, permsLoading }: UsePurchaseRecognitionsProps) {
  const { paginationEnabled } = usePaginationSetting();
  const [recognitions, setRecognitions] = useState<PurchaseRecognitionRecord[]>([]);
  const [page, setPageState] = useState(1);
  const [limit, setLimitState] = useState(50);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const lastFiltersRef = useRef<Record<string, string>>({});
  // マスタは MASTER の preset(5分)で読む。各マスタは独立した useSWR(1つの失敗が他に影響しない)
  const masterEnabled = !(permsLoading || !canRead);
  const partnersSwr = useSWR<PartnerMaster[]>(
    masterEnabled ? "/api/partners?type=SUPPLIER&type=BOTH" : null,
    () =>
      // BUG-067: 兼用(BOTH)の取引先も選べるようにする
      fetchPartnersOfTypes<PartnerMaster>(["SUPPLIER", "BOTH"]).then((data) =>
        data.filter((p) => !p.type || p.type === "SUPPLIER" || p.type === "BOTH"),
      ),
    masterOptions("仕入先"),
  );
  const productsSwr = useSWR<ProductMaster[]>(
    masterEnabled ? "/api/products" : null,
    fetchMaster<ProductMaster[]>,
    masterOptions("品目"),
  );
  // 利用者と部署は両方そろった時だけ使う(以前の Promise.all と同じ。片方の失敗は両方を空にする)
  const usersSwr = useSWR<RawUserRecord[]>(
    masterEnabled ? "/api/users" : null,
    fetchMaster<RawUserRecord[]>,
    masterOptions("ユーザー"),
  );
  const departmentsSwr = useSWR<DepartmentOption[]>(
    masterEnabled ? "/api/departments?status=active" : null,
    fetchMaster<DepartmentOption[]>,
    masterOptions("部署"),
  );
  const unitsSwr = useSWR<UnitLookup[]>(
    masterEnabled ? "/api/units" : null,
    fetchMaster<UnitLookup[]>,
    masterOptions("単位"),
  );
  const taxCategoriesSwr = useSWR<TaxCategoryLookup[]>(
    masterEnabled ? "/api/tax-categories" : null,
    fetchMaster<TaxCategoryLookup[]>,
    masterOptions("税区分"),
  );
  const accountsSwr = useSWR<AccountLookup[]>(
    masterEnabled ? "/api/accounts" : null,
    fetchMaster<AccountLookup[]>,
    masterOptions("勘定科目"),
  );
  // 追加要望: プロジェクト選択肢(発注からそのまま引き継ぎ、単独仕入は手動選択)
  const projectsSwr = useSWR<ProjectLookup[]>(
    masterEnabled ? "/api/projects?status=active" : null,
    fetchMaster<ProjectLookup[]>,
    masterOptions("プロジェクト"),
  );

  const partners = partnersSwr.data ?? NONE;
  const products = productsSwr.data ?? NONE;
  const units = unitsSwr.data ?? NONE;
  const taxCategories = taxCategoriesSwr.data ?? NONE;
  const accounts = accountsSwr.data ?? NONE;
  const projects = projectsSwr.data ?? NONE;
  const departments: DepartmentOption[] =
    (usersSwr.data !== undefined ? departmentsSwr.data : undefined) ?? NONE;
  const userMaster = useMemo<UserOption[]>(() => {
    if (!usersSwr.data || !departmentsSwr.data) return NONE;
    const fetchedDepts = departmentsSwr.data;
    return usersSwr.data.map((u) => {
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
  }, [usersSwr.data, departmentsSwr.data]);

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


  const syncRecognitions = useCallback(
    async (filters: Record<string, string>, overrides?: { page?: number; limit?: number }) => {
      if (permsLoading || !canRead) return;
      lastFiltersRef.current = filters;
      const effectivePage = overrides?.page ?? page;
      const effectiveLimit = overrides?.limit ?? limit;

      try {
        const params = new URLSearchParams();
        Object.entries(filters).forEach(([key, value]) => {
          if (value && value !== "all") {
            params.append(key, value);
          }
        });
        if (paginationEnabled) {
          params.append("page", String(effectivePage));
          params.append("limit", String(effectiveLimit));
        }
        if (sortKeys.length > 0) {
          params.append("sortBy", sortKeys.map((s) => s.key).join(","));
          params.append("sortOrder", sortKeys.map((s) => s.direction).join(","));
        }

        const data = await apiFetch<
          PurchaseRecognitionRecord[] | ApiListResponse<PurchaseRecognitionRecord>
        >(`/api/purchase-recognitions?${params.toString()}`);

        if (Array.isArray(data)) {
          setRecognitions(data);
          setTotal(data.length);
          setTotalPages(1);
        } else {
          setRecognitions(data.data);
          setTotal(data.pagination.total);
          setTotalPages(data.pagination.totalPages);
        }

        if (overrides?.page !== undefined) setPageState(overrides.page);
        if (overrides?.limit !== undefined) setLimitState(overrides.limit);
      } catch (err) {
        console.error("仕入一覧の取得に失敗しました", err);
      }
    },
    [permsLoading, canRead, paginationEnabled, page, limit, sortKeys],
  );

  const setPage = useCallback(
    (nextPage: number) => {
      void syncRecognitions(lastFiltersRef.current, { page: nextPage });
    },
    [syncRecognitions],
  );

  const setLimit = useCallback(
    (nextLimit: number) => {
      void syncRecognitions(lastFiltersRef.current, { limit: nextLimit, page: 1 });
    },
    [syncRecognitions],
  );

  const handleImportCSV = async (file: File) => {
    setIsSubmitting(true);
    setError("");
    setMessage("");

    const formData = new FormData();
    formData.append("file", file);

    try {
      const data = await apiFetch<{ message?: string }>("/api/purchase-recognitions/bulk-register", {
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

  const handleExportCSV = async () => {
    setMessage("⌛ CSVファイルを生成中...");
    try {
      const res = await fetch("/api/purchase-recognitions/csv-download", {
        method: "GET",
        credentials: "include",
      });

      if (!res.ok) throw new Error("サーバー側でのCSV生成に失敗しました");

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);

      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", `purchase_recognitions_export_${todayJst()}.csv`);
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

  const handleDeleteRecognition = async (id: string) => {
    setIsSubmitting(true);
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/purchase-recognitions/${id}/request-deletion`,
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

  const handleSubmitForApproval = async (
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) => {
    setIsSubmitting(true);
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/purchase-recognitions/${id}/submit-for-approval`,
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

  return {
    recognitions,
    sortBy: sortKeys[0]?.key ?? null,
    sortDirection: sortKeys[0]?.direction ?? "asc",
    sortKeys,
    setSort,
    paginationEnabled,
    page,
    setPage,
    limit,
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
    message,
    setMessage,
    error,
    setError,
    isSubmitting,
    setIsSubmitting,
    syncRecognitions,
    handleImportCSV,
    handleExportCSV,
    handleDeleteRecognition,
    handleSubmitForApproval,
  };
}
