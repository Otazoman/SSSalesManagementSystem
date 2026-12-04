import { useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { PaymentDetail } from "../_types";

interface UsePaymentDetailProps {
  setError: (msg: string) => void;
}

// 支払の詳細モーダルの state と、開く・閉じる
export function usePaymentDetail({ setError }: UsePaymentDetailProps) {
  const [detail, setDetail] = useState<PaymentDetail | null>(null);

  const handleOpenDetail = async (id: string) => {
    try {
      setError("");
      const data = await apiFetch<PaymentDetail>(`/api/purchase-payments/${id}`, {
        defaultErrorMessage: "支払詳細の取得に失敗しました",
      });
      setDetail(data);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    }
  };

  const handleCloseDetail = () => setDetail(null);

  return { detail, setDetail, handleOpenDetail, handleCloseDetail };
}
