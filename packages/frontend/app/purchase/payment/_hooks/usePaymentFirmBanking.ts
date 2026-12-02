import { useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { todayJst } from "../../../_shared/jst-date";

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
}

// ファームバンキング: 一覧での選択+振込データ作成モーダルの状態と、確認・ダウンロード
export function usePaymentFirmBanking({ setMessage, setError, refreshPayments }: UsePaymentFirmBankingProps) {
  const [selectedPaymentIds, setSelectedPaymentIds] = useState<string[]>([]);
  const [isFirmBankingModalOpen, setIsFirmBankingModalOpen] = useState(false);
  const [firmBankingTransferDate, setFirmBankingTransferDate] = useState(
    todayJst(),
  );
  const [firmBankingPreview, setFirmBankingPreview] = useState<FirmBankingPreviewResult | null>(null);
  const [isFirmBankingLoading, setIsFirmBankingLoading] = useState(false);

  // ファームバンキング: 一覧での選択トグル
  const handleToggleSelectPayment = (id: string) => {
    setSelectedPaymentIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleOpenFirmBankingModal = () => {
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
      setSelectedPaymentIds([]);
      void refreshPayments();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsFirmBankingLoading(false);
    }
  };

  return {
    selectedPaymentIds,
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
