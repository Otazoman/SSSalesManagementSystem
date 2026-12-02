import { useState } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import {
  buildFilterListUrlBuilder,
  usePurchaseDocumentList,
} from "../../_shared/use-purchase-document-list";
import { PaymentRecord, PartnerMaster } from "../_types";
import { todayJst } from "../../../_shared/jst-date";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";

interface UsePaymentProps {
  canRead: boolean;
  permsLoading: boolean;
}

const NO_PARTNERS: never[] = [];

const buildPaymentListUrl = buildFilterListUrlBuilder("/api/purchase-payments");

// Item10 Phase5: sales/billing/_hooks/useBilling.tsと同じ構成(一覧+マスタ取得+CSV入出力)
export function usePayment({ canRead, permsLoading }: UsePaymentProps) {
  const { paginationEnabled } = usePaginationSetting();
  // 一覧の読み込み(SWR)。ヘッダクリックソート(追加要望D・J-1-a)もこの中で持つ
  const list = usePurchaseDocumentList<Record<string, string>, PaymentRecord>({
    enabled: !(permsLoading || !canRead),
    paginationEnabled,
    initialFilters: {},
    buildUrl: buildPaymentListUrl,
    sortResetsPage: false,
    errorLabel: "支払一覧の取得に失敗しました",
  });
  const { requestList } = list;
  // 仕入先の選択肢(マスタ。BUG-067: 兼用(BOTH)の取引先も選べるようにする)
  const partnersSwr = useSWR<PartnerMaster[]>(
    permsLoading || !canRead ? null : "/api/partners?type=SUPPLIER&type=BOTH",
    () =>
      fetchPartnersOfTypes<PartnerMaster>(["SUPPLIER", "BOTH"]).then((data) =>
        data.filter((p) => !p.type || p.type === "SUPPLIER" || p.type === "BOTH"),
      ),
    {
      ...MASTER_SWR_OPTIONS,
      onError: (err: unknown) => console.error("取引先マスタの取得に失敗しました", err),
    },
  );
  const partners = partnersSwr.data ?? NO_PARTNERS;

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 従来の sync 関数(検索条件の変化・取込後の再読み込みで呼ぶ)。ページ・件数は今の値を使う
  const syncPayments = requestList;

  const handleExportCSV = async () => {
    setMessage("⌛ CSVファイルを生成中...");
    try {
      const res = await fetch("/api/purchase-payments/csv-download", {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) throw new Error("サーバー側でのCSV生成に失敗しました");

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", `payment_export_${todayJst()}.csv`);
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
  const handleImportCSV = async (file: File, url = "/api/purchase-payments/bulk-register") => {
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
    payments: list.records,
    sortBy: list.sortKeys[0]?.key ?? null,
    sortDirection: list.sortKeys[0]?.direction ?? "asc",
    sortKeys: list.sortKeys,
    setSort: list.setSort,
    paginationEnabled,
    page: list.page,
    setPage: list.setPage,
    limit: list.limit,
    setLimit: list.setLimit,
    total: list.total,
    totalPages: list.totalPages,
    partners,
    message,
    setMessage,
    error,
    setError,
    isSubmitting,
    setIsSubmitting,
    syncPayments,
    handleExportCSV,
    handleImportCSV,
  };
}
