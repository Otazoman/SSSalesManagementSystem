import { useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { todayJst } from "shared/date/jst-date";
import { useListSelection } from "../../../_shared/hooks/use-list-selection";
import { useSelectAllMatching } from "../../../_shared/hooks/use-select-all-matching";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { bulkConfirmMessage, zenginLimitError } from "../../../_shared/hooks/bulk-select-guard";
import type { PaymentRecord } from "../_types";

// ファームバンキング: 振込データ作成前の確認結果
export interface FirmBankingPreviewResult {
  recordCount: number;
  totalAmount: number;
  warnings: string[];
}

interface UsePaymentFirmBankingProps {
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
  refreshPayments: () => Promise<void>;
  /** 一覧の適用中の検索条件(変わると選択を解除する) */
  resetKey?: string;
  /** 適用中の検索条件の一覧URL(条件に合う全件の選択に使う) */
  listUrl?: string | null;
}

// ファームバンキング: 一覧での選択+振込データ作成モーダルの状態と、確認・ダウンロード
export function usePaymentFirmBanking({
  setMessage,
  setError,
  refreshPayments,
  resetKey = "",
  listUrl = null,
}: UsePaymentFirmBankingProps) {
  const confirm = useConfirm();
  // 一覧の選択(ページをまたいで保持)。消込済み(RECONCILED)の支払は選択できない(従来どおり)
  const paymentSelection = useListSelection<PaymentRecord>({
    getId: (p) => p.id,
    resetKey,
    isSelectable: (p) => p.reconciliationStatus !== "RECONCILED",
  });
  const selectedPaymentIds = paymentSelection.selectedIds;
  // PERF-12: 条件に合う全件を選択(上限超過は 400 の案内をそのまま表示する)
  const paymentSelectAll = useSelectAllMatching<PaymentRecord>({
    selectAllPath: "/api/purchase-payments/select-all",
    listUrl,
    addRows: paymentSelection.addRows,
  });
  const [isFirmBankingModalOpen, setIsFirmBankingModalOpen] = useState(false);
  const [firmBankingTransferDate, setFirmBankingTransferDate] = useState(
    todayJst(),
  );
  const [firmBankingPreview, setFirmBankingPreview] = useState<FirmBankingPreviewResult | null>(null);
  const [isFirmBankingLoading, setIsFirmBankingLoading] = useState(false);

  // ファームバンキング: 一覧での選択トグル
  const handleToggleSelectPayment = (row: PaymentRecord) => {
    paymentSelection.toggle(row);
  };

  const handleOpenFirmBankingModal = () => {
    // 全銀振込データは一度に ZENGIN_BULK_MAX 件まで。超えたら開かず案内する
    const limitError = zenginLimitError(selectedPaymentIds.length);
    if (limitError) {
      setError(limitError);
      return;
    }
    // BUG-120: エラーはモーダルの中にも出すため、前の操作のエラーを残さない
    setError("");
    setFirmBankingPreview(null);
    setFirmBankingTransferDate(todayJst());
    setIsFirmBankingModalOpen(true);
  };

  const handleCloseFirmBankingModal = () => {
    setIsFirmBankingModalOpen(false);
    setFirmBankingPreview(null);
  };

  const handlePreviewFirmBanking = async () => {
    setError("");
    setIsFirmBankingLoading(true);
    try {
      const data = await apiFetch<FirmBankingPreviewResult>(
        "/api/purchase-payments/firm-banking-preview",
        {
          method: "POST",
          json: { paymentHeaderIds: selectedPaymentIds, transferDate: firmBankingTransferDate },
          defaultErrorMessage: "振込データの確認に失敗しました",
        },
      );
      setFirmBankingPreview(data);
    } catch (err) {
      // BUG-120: 確認に失敗したら、前の確認の結果(ダウンロードできる状態)を残さない
      setFirmBankingPreview(null);
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsFirmBankingLoading(false);
    }
  };

  // apiFetchはJSONレスポンス前提のため、バイナリファイルはhandleExportCSVと同じく生fetchで扱う
  const handleDownloadFirmBanking = async () => {
    setError("");
    setMessage("");
    const limitError = zenginLimitError(selectedPaymentIds.length);
    if (limitError) {
      setError(limitError);
      return;
    }
    if (!(await confirm(bulkConfirmMessage(selectedPaymentIds.length)))) return;
    setIsFirmBankingLoading(true);
    try {
      const res = await fetch("/api/purchase-payments/firm-banking-export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          paymentHeaderIds: selectedPaymentIds,
          transferDate: firmBankingTransferDate,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.message || "振込データファイルの作成に失敗しました");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", `furikomi_${firmBankingTransferDate.replace(/-/g, "")}.txt`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setMessage("ファームバンキング振込データファイルをダウンロードしました");
      setIsFirmBankingModalOpen(false);
      paymentSelection.clear();
      void refreshPayments();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsFirmBankingLoading(false);
    }
  };

  return {
    selectedPaymentIds,
    paymentSelection,
    paymentSelectAll,
    handleToggleSelectPayment,
    isFirmBankingModalOpen,
    firmBankingTransferDate,
    setFirmBankingTransferDate,
    firmBankingPreview,
    isFirmBankingLoading,
    handleOpenFirmBankingModal,
    handleCloseFirmBankingModal,
    handlePreviewFirmBanking,
    handleDownloadFirmBanking,
  };
}
