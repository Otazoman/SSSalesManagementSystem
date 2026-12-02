import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { PaymentDetail } from "../_types";
import type { ConfirmFn } from "../../../_shared/hooks/use-confirm";
import { deletePurchaseRefund, registerPurchaseRefund } from "./purchase-refund-api";
import type { RefundPayload } from "../../../_shared/refunds";

interface UsePaymentRecordActionsProps {
  confirm: ConfirmFn;
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
  handleOpenDetail: (id: string) => Promise<void>;
  setDetail: (value: PaymentDetail | null) => void;
  refreshPayments: () => Promise<void>;
}

// 支払の操作: 支払消込の記録・取消、返金、支払の削除、承認申請
export function usePaymentRecordActions({
  confirm,
  setMessage,
  setError,
  handleOpenDetail,
  setDetail,
  refreshPayments,
}: UsePaymentRecordActionsProps) {
  // REQ-030 手順4b: 合計がマイナスの支払への、仕入先からの返金
  const handleRegisterRefund = async (payload: RefundPayload) => {
    setError("");
    setMessage("");
    try {
      setMessage(await registerPurchaseRefund(payload));
      if (payload.sourceType === "PAYMENT") void handleOpenDetail(payload.sourceId);
      void refreshPayments();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  const handleDeleteRefund = async (paymentHeaderId: string, refundId: string) => {
    if (!(await confirm(`返金[${refundId}]を削除しますか？`))) return false;
    setError("");
    setMessage("");
    try {
      setMessage(await deletePurchaseRefund(refundId));
      void handleOpenDetail(paymentHeaderId);
      void refreshPayments();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  // REQ-030 手順2: 支払消込の取消(支払消込の承認が有効な時は取消の承認の申請になる)
  const handleCancelDisbursement = async (paymentHeaderId: string, disbursementId: string) => {
    if (!(await confirm("この支払消込を取り消しますか？\n(支払消込の承認が有効な時は、取消の承認を申請します)"))) return false;
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/purchase-payments/${paymentHeaderId}/disbursements/${encodeURIComponent(disbursementId)}`,
        { method: "DELETE", defaultErrorMessage: "支払消込の取消に失敗しました" },
      );
      setMessage(data.message || "支払消込を取り消しました");
      void handleOpenDetail(paymentHeaderId);
      void refreshPayments();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  // REQ-030 手順2: 支払の削除(下書きで、支払消込が無い支払だけ。つないでいた仕入は未払に戻る)
  const handleDeletePayment = async (paymentHeaderId: string) => {
    if (!(await confirm(`支払[${paymentHeaderId}]を削除しますか？\n(つないでいた仕入は未払に戻ります)`))) return false;
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(`/api/purchase-payments/${encodeURIComponent(paymentHeaderId)}`, {
        method: "DELETE",
        defaultErrorMessage: "支払の削除に失敗しました",
      });
      setMessage(data.message || "支払を削除しました");
      setDetail(null);
      void refreshPayments();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  const handleRecordDisbursement = async (
    paymentHeaderId: string,
    payload: {
      paidDate: string;
      amount: number;
      method: string;
      memo?: string;
      // REQ-030 手順4b: 不足を差額として消込に含める
      adjustment?: { reason: "FEE" | "DISCOUNT" | "OTHER"; amount: number };
    },
  ) => {
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/purchase-payments/${paymentHeaderId}/disbursements`,
        {
          method: "POST",
          json: payload,
          defaultErrorMessage: "支払消込の記録に失敗しました",
        },
      );
      setMessage(data.message || "支払消込を記録しました");
      void handleOpenDetail(paymentHeaderId);
      void refreshPayments();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  // REQ-026: 支払の承認申請(会社設定で支払の承認が ON の時だけ使う)。承認されると支払の記録・総合振込データの対象になる
  const handleSubmitForApproval = async (id: string) => {
    if (!(await confirm(`支払 [ ${id} ] の承認を申請しますか？`))) return;
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(`/api/purchase-payments/${id}/submit-for-approval`, {
        method: "POST",
        json: { applicantDepartmentSurrogateId: null },
        defaultErrorMessage: "承認申請に失敗しました",
      });
      setMessage(data.message || "支払の承認を申請しました");
      void handleOpenDetail(id);
      void refreshPayments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "承認申請に失敗しました");
    }
  };

  return {
    handleRegisterRefund,
    handleDeleteRefund,
    handleCancelDisbursement,
    handleDeletePayment,
    handleRecordDisbursement,
    handleSubmitForApproval,
  };
}
