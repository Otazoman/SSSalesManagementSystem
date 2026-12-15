import { useState, useMemo } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import {
  buildCsvUrlOfFilters,
  buildFilterListUrlBuilder,
  usePurchaseDocumentList,
} from "../../_shared/use-purchase-document-list";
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
import { todayJst } from "shared/date/jst-date";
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

const buildPurchaseRecognitionListUrl = buildFilterListUrlBuilder("/api/purchase-recognitions");

function fetchMaster<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

// Item10: sales/invoices/_hooks/useSalesInvoices.tsと同じ構成(メール送信・特殊ダミーデータ生成は対象外)
export function usePurchaseRecognitions({ canRead, permsLoading }: UsePurchaseRecognitionsProps) {
  // 一覧の読み込み(SWR)。ヘッダクリックソート(追加要望D・J-1-a)もこの中で持つ
  const list = usePurchaseDocumentList<Record<string, string>, PurchaseRecognitionRecord>({
    enabled: !(permsLoading || !canRead),
    initialFilters: {},
    buildUrl: buildPurchaseRecognitionListUrl,
    sortResetsPage: false,
    errorLabel: "仕入一覧の取得に失敗しました",
  });
  const { requestList } = list;
  // マスタは MASTER の preset(5分)で読む。各マスタは独立した useSWR(1つの失敗が他に影響しない)
  const masterEnabled = !(permsLoading || !canRead);
  const partnersSwr = useSWR<PartnerMaster[]>(
    masterEnabled ? "/api/partners?type=SUPPLIER&type=BOTH" : null,
    () =>
      // BUG-067: 兼用(BOTH)の取引先も選べるようにする
      fetchPartnersOfTypes<PartnerMaster>(["SUPPLIER", "BOTH"]).then((data) =>
        data.filter((p) => !p.type || p.type === "SUPPLIER" || p.type === "BOTH"),
      ),
    masterSwrOptions("仕入先マスタ"),
  );
  const productsSwr = useSWR<ProductMaster[]>(
    masterEnabled ? "/api/products" : null,
    fetchMaster<ProductMaster[]>,
    masterSwrOptions("品目マスタ"),
  );
  // 利用者と部署は両方そろった時だけ使う(以前の Promise.all と同じ。片方の失敗は両方を空にする)
  const usersSwr = useSWR<RawUserRecord[]>(
    masterEnabled ? "/api/users" : null,
    fetchMaster<RawUserRecord[]>,
    masterSwrOptions("ユーザーマスタ"),
  );
  const departmentsSwr = useSWR<DepartmentOption[]>(
    masterEnabled ? "/api/departments?status=active" : null,
    fetchMaster<DepartmentOption[]>,
    masterSwrOptions("部署マスタ"),
  );
  const unitsSwr = useSWR<UnitLookup[]>(
    masterEnabled ? "/api/units" : null,
    fetchMaster<UnitLookup[]>,
    masterSwrOptions("単位マスタ"),
  );
  const taxCategoriesSwr = useSWR<TaxCategoryLookup[]>(
    masterEnabled ? "/api/tax-categories" : null,
    fetchMaster<TaxCategoryLookup[]>,
    masterSwrOptions("税区分マスタ"),
  );
  const accountsSwr = useSWR<AccountLookup[]>(
    masterEnabled ? "/api/accounts" : null,
    fetchMaster<AccountLookup[]>,
    masterSwrOptions("勘定科目マスタ"),
  );
  // 追加要望: プロジェクト選択肢(発注からそのまま引き継ぎ、単独仕入は手動選択)
  const projectsSwr = useSWR<ProjectLookup[]>(
    masterEnabled ? "/api/projects?status=active" : null,
    fetchMaster<ProjectLookup[]>,
    masterSwrOptions("プロジェクトマスタ"),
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

  // 従来の sync 関数(検索条件の変化・保存後の再読み込みで呼ぶ)。ページ・件数は今の値を使う
  const syncRecognitions = requestList;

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
      // PERF-14: 適用中の検索条件で絞る。ページ・件数・並び順は付けない
      const res = await fetch(buildCsvUrlOfFilters("/api/purchase-recognitions/csv-download", buildPurchaseRecognitionListUrl, list.lastFilters), {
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

  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "仕入先マスタ", error: partnersSwr.error, retry: partnersSwr.mutate },
    { label: "品目マスタ", error: productsSwr.error, retry: productsSwr.mutate },
    { label: "ユーザーマスタ", error: usersSwr.error, retry: usersSwr.mutate },
    { label: "部署マスタ", error: departmentsSwr.error, retry: departmentsSwr.mutate },
    { label: "単位マスタ", error: unitsSwr.error, retry: unitsSwr.mutate },
    { label: "税区分マスタ", error: taxCategoriesSwr.error, retry: taxCategoriesSwr.mutate },
    { label: "勘定科目マスタ", error: accountsSwr.error, retry: accountsSwr.mutate },
    { label: "プロジェクトマスタ", error: projectsSwr.error, retry: projectsSwr.mutate },
  ]);

  return {
    masterLoadFailures,
    recognitions: list.records,
    sortBy: list.sortKeys[0]?.key ?? null,
    sortDirection: list.sortKeys[0]?.direction ?? "asc",
    sortKeys: list.sortKeys,
    setSort: list.setSort,
    page: list.page,
    setPage: list.setPage,
    limit: list.limit,
    setLimit: list.setLimit,
    total: list.total,
    totalPages: list.totalPages,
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
