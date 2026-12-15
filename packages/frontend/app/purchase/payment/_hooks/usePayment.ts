import { useState } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import {
  buildCsvUrlOfFilters,
  buildFilterListUrlBuilder,
  usePurchaseDocumentList,
} from "../../_shared/use-purchase-document-list";
import { PaymentRecord, PartnerMaster } from "../_types";
import { todayJst } from "shared/date/jst-date";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

interface UsePaymentProps {
  canRead: boolean;
  permsLoading: boolean;
}

const NO_PARTNERS: never[] = [];

const buildPaymentListUrl = buildFilterListUrlBuilder("/api/purchase-payments");

// Item10 Phase5: sales/billing/_hooks/useBilling.tsと同じ構成(一覧+マスタ取得+CSV入出力)
export function usePayment({ canRead, permsLoading }: UsePaymentProps) {
  // 一覧の読み込み(SWR)。ヘッダクリックソート(追加要望D・J-1-a)もこの中で持つ
  const list = usePurchaseDocumentList<Record<string, string>, PaymentRecord>({
    enabled: !(permsLoading || !canRead),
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
  const masterLoadFailures = useMasterLoadErrors([{ label: "仕入先マスタ", error: partnersSwr.error, retry: partnersSwr.mutate }]);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 従来の sync 関数(検索条件の変化・取込後の再読み込みで呼ぶ)。ページ・件数は今の値を使う
  const syncPayments = requestList;

  const handleExportCSV = async () => {
    setMessage("⌛ CSVファイルを生成中...");
    try {
      // PERF-14: 適用中の検索条件で絞る。ページ・件数・並び順は付けない
      const res = await fetch(buildCsvUrlOfFilters("/api/purchase-payments/csv-download", buildPaymentListUrl, list.lastFilters), {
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
    /** 適用中の検索条件の一覧URL(条件に合う全件の選択に使う。ページ・並び順は付けない) */
    listUrl: permsLoading || !canRead ? null : buildCsvUrlOfFilters("/api/purchase-payments", buildPaymentListUrl, list.lastFilters),
    masterLoadFailures,
    payments: list.records,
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
