import { useState, useEffect } from "react";
import { BillingSearchFilters } from "../_types";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import type { ConfirmFn } from "../../../_shared/hooks/use-confirm";

interface UseBillingListProps {
  syncBillings: (filters: Record<string, string>) => Promise<void>;
  handleImportCSV: (file: File, url?: string) => Promise<boolean>;
  confirm: ConfirmFn;
}

// 請求一覧の絞り込み(検索条件・区分・消込状態)と、一覧の再読み込み、CSV取込
export function useBillingList({ syncBillings, handleImportCSV, confirm }: UseBillingListProps) {
  const [filterMode, setFilterMode] = useState<string>("all");
  const [filterReconciliationStatus, setFilterReconciliationStatus] = useState<string>("all");
  const [filters, setFilters] = useState<BillingSearchFilters>({
    id: "",
    title: "",
    partnerId: "",
    startDate: "",
    endDate: "",
  });

  // BUG-031: 入力のたびに検索しないよう、少し待ってから検索する
  const debouncedFilters = useDebouncedValue(filters);
  useEffect(() => {
    void syncBillings({
      ...debouncedFilters,
      mode: filterMode === "all" ? "" : filterMode,
      reconciliationStatus: filterReconciliationStatus === "all" ? "" : filterReconciliationStatus,
    });
  }, [debouncedFilters, filterMode, filterReconciliationStatus, syncBillings]);

  const handleClearSearch = () => {
    setFilters({ id: "", title: "", partnerId: "", startDate: "", endDate: "" });
    setFilterMode("all");
    setFilterReconciliationStatus("all");
  };

  const refreshBillings = () =>
    syncBillings({
      ...filters,
      mode: filterMode === "all" ? "" : filterMode,
      reconciliationStatus: filterReconciliationStatus === "all" ? "" : filterReconciliationStatus,
    });

  const handleCSVImportChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (
      !(await confirm(
        `選択したCSVファイル [ ${file.name} ] を読み込んで、請求データをCSVインポート(登録・同期)しますか？\n※既存の同一コードデータは明細含め上書きされます。`,
      ))
    ) {
      e.target.value = "";
      return;
    }

    const success = await handleImportCSV(file);
    if (success) {
      void refreshBillings();
    }
    e.target.value = "";
  };

  // BUG-060: 入金消込のCSV取込(画面が無く、APIでしか取り込めなかった)。入金消込の記録を「追加」する取込のため、
  // 同じファイルを2回取り込むとサーバー側でエラーになり、1件も登録しない(既存の二重取込チェック)
  const handlePaymentReceiptsCSVImportChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (
      !(await confirm(
        `選択したCSVファイル [ ${file.name} ] を読み込んで、入金消込を記録しますか？\n※入金の記録を追加する取込です。同じファイルを2回取り込むとエラーになり、1件も登録しません。\n(列: billingHeaderId,receivedDate,amount,method,memo)`,
      ))
    ) {
      e.target.value = "";
      return;
    }

    const success = await handleImportCSV(file, "/api/sales-billing/payment-receipts/bulk-register");
    if (success) {
      void refreshBillings();
    }
    e.target.value = "";
  };

  return {
    // 適用中の検索条件(一括操作の選択を解除する基準)
    appliedFilterKey: JSON.stringify({
      ...debouncedFilters,
      mode: filterMode === "all" ? "" : filterMode,
      reconciliationStatus: filterReconciliationStatus === "all" ? "" : filterReconciliationStatus,
    }),
    filterMode,
    setFilterMode,
    filterReconciliationStatus,
    setFilterReconciliationStatus,
    filters,
    setFilters,
    handleClearSearch,
    refreshBillings,
    handleCSVImportChange,
    handlePaymentReceiptsCSVImportChange,
  };
}
