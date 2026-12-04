import { useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { usePermissionContext } from "../../../_shared/app/permission-context";
import type { ConfirmFn } from "../../../_shared/hooks/use-confirm";
import { bulkSendWithIssuedPdf } from "../../../_shared/report-pdf/issue-report-pdf";

interface UseBillingBulkMailProps {
  confirm: ConfirmFn;
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
  setIsMailSending: (value: boolean) => void;
}

// 追加要望: 一覧からの一括メール送信用チェックボックス選択(sales/invoicesと同型)と、一括送信
export function useBillingBulkMail({ confirm, setMessage, setError, setIsMailSending }: UseBillingBulkMailProps) {
  const [selectedBillingIds, setSelectedBillingIds] = useState<string[]>([]);
  // 一括送信の操作者(ログイン中のユーザーID)。読み込み前は undefined になり、送信から省かれる
  const { user: currentUser } = usePermissionContext();

  // 追加要望: 一覧からの一括メール送信ハンドラー(sales/invoicesのhandleBulkMailSendActionと同型)。
  // PDF未発行の請求も送信時にサーバー側で自動生成されるため、状態(DRAFT/ISSUED)を問わず選択できる
  const handleToggleSelectBilling = (id: string) => {
    setSelectedBillingIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBulkMailSendAction = async () => {
    if (selectedBillingIds.length === 0) return;
    if (
      !(await confirm(`選択された ${selectedBillingIds.length} 件の請求書を一括メール送信してよろしいですか？`))
    ) {
      return;
    }

    setIsMailSending(true);
    setMessage("");
    setError("");
    try {
      const data = await bulkSendWithIssuedPdf("/api/sales-billing", selectedBillingIds, (targetIds) =>
        apiFetch<{ message?: string }>("/api/sales-billing/bulk-send-email", {
        method: "POST",
        json: { billingHeaderIds: targetIds,
          fallbackOperatorId: currentUser?.id,
        },
        defaultErrorMessage: "一括送信リレーに失敗しました",
      }),
      );
      setMessage(data.message || "一括送信を予約しました");
      setSelectedBillingIds([]);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsMailSending(false);
    }
  };

  return {
    selectedBillingIds,
    handleToggleSelectBilling,
    handleBulkMailSendAction,
  };
}
