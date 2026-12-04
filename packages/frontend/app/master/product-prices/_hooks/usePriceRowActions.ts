import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import type { PriceRecord } from "../_types";

interface UsePriceRowActionsProps {
  canCreate: boolean;
  canDelete: boolean;
  isProductPriceWfEnabled: boolean;
  applicantDepartmentSurrogateId: string | null;
  editingId: string | null;
  isSubmitting: boolean;
  setIsSubmitting: (value: boolean) => void;
  setMessage: (value: string) => void;
  setError: (value: string) => void;
  onError?: (msg: string) => void;
  handleCloseForm: () => void;
  syncPrices: () => Promise<unknown>;
  confirm: ReturnType<typeof useConfirm>;
}

// 一覧の行からの単価設定の削除・無効化(無効化は承認機能が有効な時は承認申請を経由する)
export function usePriceRowActions({
  canCreate,
  canDelete,
  isProductPriceWfEnabled,
  applicantDepartmentSurrogateId,
  editingId,
  isSubmitting,
  setIsSubmitting,
  setMessage,
  setError,
  onError,
  handleCloseForm,
  syncPrices,
  confirm,
}: UsePriceRowActionsProps) {
  const handleDeletePrice = async (id: string) => {
    if (!canDelete) return;
    if (!(await confirm("単価設定を削除しますか？"))) return;

    try {
      await apiFetch(`/api/product-prices/${id}`, {
        method: "DELETE",
        defaultErrorMessage: "削除に失敗しました",
      });

      setMessage("単価設定を削除しました");
      if (editingId === id) handleCloseForm();
      await syncPrices();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "削除に失敗しました";
      setError(errMsg);
      if (onError) onError(errMsg);
    }
  };

  // 無効化。取引先・単位等と同じく、承認機能有効時は直接無効化せず承認申請を経由する。
  const handleSuspendPrice = async (p: PriceRecord) => {
    // TSK-020: 無効化のボタンと同じ条件(品目単価の無効化は POST /register で書き込むため登録の権限も要る)
    if (!(canDelete && canCreate) || isSubmitting) return;
    if (!(await confirm(`単価設定 [${p.id}] を無効化しますか？`))) return;

    setError("");
    setMessage("");
    setIsSubmitting(true);

    try {
      if (isProductPriceWfEnabled) {
        await apiFetch("/api/product-prices/register", {
          method: "POST",
          json: {
            id: p.id,
            itemId: p.itemId,
            priceType: p.priceType,
            partnerId: p.partnerId,
            minQuantity: p.minQuantity,
            unitPrice: p.unitPrice,
            unitCode: p.unitCode,
            status: "temporary",
          },
          defaultErrorMessage: "マスタ本体への一時保存(仮登録)に失敗しました",
        });

        await apiFetch("/api/approvals/request-update", {
          method: "POST",
          json: {
            targetType: "master_prices",
            targetId: p.id,
            requestType: "UPDATE",
            payload: {
              itemId: p.itemId,
              priceType: p.priceType,
              partnerId: p.partnerId,
              minQuantity: p.minQuantity,
              unitPrice: p.unitPrice,
              unitCode: p.unitCode,
              status: "suspended",
              previousStatus: p.status,
            },
            applicantDepartmentSurrogateId,
            comment: `単価設定[${p.id}] 無効化申請`,
          },
          defaultErrorMessage: "無効化の申請に失敗しました",
        });

        setMessage("単価設定の無効化をワークフローへ申請しました(承認待ちロック)");
      } else {
        await apiFetch("/api/product-prices/register", {
          method: "POST",
          json: {
            id: p.id,
            itemId: p.itemId,
            priceType: p.priceType,
            partnerId: p.partnerId,
            minQuantity: p.minQuantity,
            unitPrice: p.unitPrice,
            unitCode: p.unitCode,
            status: "suspended",
          },
          defaultErrorMessage: "無効化に失敗しました",
        });
        setMessage("単価設定を無効化しました");
      }

      if (editingId === p.id) handleCloseForm();
      await syncPrices();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return { handleDeletePrice, handleSuspendPrice };
}
