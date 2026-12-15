import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { usePermissionContext } from "../../../_shared/app/permission-context";
import type { ConfirmFn } from "../../../_shared/hooks/use-confirm";
import { bulkSendWithIssuedPdf } from "../../../_shared/report-pdf/issue-report-pdf";
import { useListSelection } from "../../../_shared/hooks/use-list-selection";
import { useSelectAllMatching } from "../../../_shared/hooks/use-select-all-matching";
import { bulkSelectLimitError } from "../../../_shared/hooks/bulk-select-guard";
import type { BillingRecord } from "../_types";

interface UseBillingBulkMailProps {
  confirm: ConfirmFn;
  setMessage: (msg: string) => void;
  setError: (msg: string) => void;
  setIsMailSending: (value: boolean) => void;
  /** 一覧の適用中の検索条件(変わると選択を解除する) */
  resetKey?: string;
  /** 一覧の適用中の検索条件の一覧URL(条件に合う全件の選択に使う) */
  listUrl?: string | null;
}

// 追加要望: 一覧からの一括メール送信用チェックボックス選択(sales/invoicesと同型)と、一括送信
export function useBillingBulkMail({
  confirm,
  setMessage,
  setError,
  setIsMailSending,
  resetKey = "",
  listUrl = null,
}: UseBillingBulkMailProps) {
  // 一覧の選択(ページをまたいで保持)。PERF-12: 共通の useListSelection を使う
  const billingSelection = useListSelection<BillingRecord>({ getId: (b) => b.id, resetKey });
  const selectedBillingIds = billingSelection.selectedIds;
  // PERF-12: 条件に合う全件を選択(上限超過は 400 の案内をそのまま表示する)
  const billingSelectAll = useSelectAllMatching<BillingRecord>({
    selectAllPath: "/api/sales-billing/select-all",
    listUrl,
    addRows: billingSelection.addRows,
  });
  // 一括送信の操作者(ログイン中のユーザーID)。読み込み前は undefined になり、送信から省かれる
  const { user: currentUser } = usePermissionContext();

  // 追加要望: 一覧からの一括メール送信ハンドラー(sales/invoicesのhandleBulkMailSendActionと同型)。
  // PDF未発行の請求も送信時にサーバー側で自動生成されるため、状態(DRAFT/ISSUED)を問わず選択できる
  const handleToggleSelectBilling = (row: BillingRecord) => {
    billingSelection.toggle(row);
  };

  const handleBulkMailSendAction = async () => {
    if (selectedBillingIds.length === 0) return;
    const limitError = bulkSelectLimitError(selectedBillingIds.length);
    if (limitError) {
      setError(limitError);
      return;
    }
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
      billingSelection.clear();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsMailSending(false);
    }
  };

  return {
    selectedBillingIds,
    billingSelection,
    billingSelectAll,
    handleToggleSelectBilling,
    handleBulkMailSendAction,
  };
}
