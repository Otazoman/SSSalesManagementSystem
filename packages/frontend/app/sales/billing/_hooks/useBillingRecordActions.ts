import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { AdjustmentReason, RefundPayload } from "../_types";
import type { ConfirmFn } from "../../../_shared/hooks/use-confirm";
import { issueReportPdf } from "../../../_shared/report-pdf/issue-report-pdf";
import { deleteRefund, registerRefund } from "./refund-api";

interface UseBillingRecordActionsProps {
  confirm: ConfirmFn;
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
  handleOpenDetail: (id: string) => Promise<void>;
  handleCloseDetail: () => void;
  refreshBillings: () => Promise<void>;
}

// 請求の操作: 請求書PDFの発行、承認申請、入金消込の記録・取消、返金、請求の削除
export function useBillingRecordActions({
  confirm,
  setMessage,
  setError,
  handleOpenDetail,
  handleCloseDetail,
  refreshBillings,
}: UseBillingRecordActionsProps) {
  const handleGeneratePDF = async (id: string) => {
    if (!(await confirm(`請求 [ ${id} ] の請求書PDFを発行しますか？`))) return;
    setMessage("⌛ PDFファイルを生成中...");
    setError("");
    try {
      const data = await issueReportPdf<{ message?: string }>("/api/sales-billing", id, { defaultErrorMessage: "PDF生成に失敗しました" });
      setMessage(data.message || "請求書PDFの生成に成功しました");
      void handleOpenDetail(id);
      void refreshBillings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "PDF生成に失敗しました");
      setMessage("");
    }
  };

  // REQ-017: 請求の承認申請(会社設定で請求の承認が ON の時だけ使う)。承認されると PDF を発行できる
  const handleSubmitForApproval = async (id: string) => {
    if (!(await confirm(`請求 [ ${id} ] の承認を申請しますか？`))) return;
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(`/api/sales-billing/${id}/submit-for-approval`, {
        method: "POST",
        json: { applicantDepartmentSurrogateId: null },
        defaultErrorMessage: "承認申請に失敗しました",
      });
      setMessage(data.message || "請求の承認を申請しました");
      void handleOpenDetail(id);
      void refreshBillings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "承認申請に失敗しました");
    }
  };

  const handleRecordPaymentReceipt = async (
    billingHeaderId: string,
    payload: {
      receivedDate: string;
      amount: number;
      method: string;
      memo?: string;
      // REQ-030 手順4a: 不足を差額として消込に含める
      adjustment?: { reason: AdjustmentReason; amount: number };
    },
  ) => {
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/sales-billing/${billingHeaderId}/payment-receipts`,
        {
          method: "POST",
          json: payload,
          defaultErrorMessage: "入金消込の記録に失敗しました",
        },
      );
      setMessage(data.message || "入金消込を記録しました");
      void handleOpenDetail(billingHeaderId);
      void refreshBillings();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  // REQ-030 手順4a: 合計がマイナスの請求への返金
  const handleRegisterRefund = async (payload: RefundPayload) => {
    setError("");
    setMessage("");
    try {
      setMessage(await registerRefund(payload));
      if (payload.sourceType === "BILLING") void handleOpenDetail(payload.sourceId);
      void refreshBillings();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  const handleDeleteRefund = async (billingHeaderId: string, refundId: string) => {
    if (!(await confirm(`返金[${refundId}]を削除しますか？`))) return false;
    setError("");
    setMessage("");
    try {
      setMessage(await deleteRefund(refundId));
      void handleOpenDetail(billingHeaderId);
      void refreshBillings();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  // 請求の削除(サーバーの deleteBilling が、承認申請中・入金消込あり・承認申請中の入金ありを拒否する)。紐づけた売上は未請求に戻る
  const handleDeleteBilling = async (id: string) => {
    if (!(await confirm(`請求[${id}]を削除しますか？\n(紐づけていた売上は未請求に戻ります)`))) return false;
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(`/api/sales-billing/${encodeURIComponent(id)}`, {
        method: "DELETE",
        defaultErrorMessage: "請求の削除に失敗しました",
      });
      // 詳細を閉じると結果の表示も消すため(BUG-120)、閉じてから結果を出す
      handleCloseDetail();
      setMessage(data.message || "請求を削除しました");
      void refreshBillings();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  // REQ-030 手順2: 入金消込の取消(承認機能が有効な時は取消の承認の申請になる)
  const handleCancelPaymentReceipt = async (billingHeaderId: string, receiptId: string) => {
    if (!(await confirm("この入金消込を取り消しますか？\n(入金の承認が有効な時は、取消の承認を申請します)"))) return false;
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/sales-billing/${billingHeaderId}/payment-receipts/${encodeURIComponent(receiptId)}`,
        { method: "DELETE", defaultErrorMessage: "入金消込の取消に失敗しました" },
      );
      setMessage(data.message || "入金消込を取り消しました");
      void handleOpenDetail(billingHeaderId);
      void refreshBillings();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  return {
    handleGeneratePDF,
    handleSubmitForApproval,
    handleRecordPaymentReceipt,
    handleCancelPaymentReceipt,
    handleRegisterRefund,
    handleDeleteRefund,
    handleDeleteBilling,
  };
}
