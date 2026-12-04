import { useState, useEffect } from "react";
import { ItemReorderSettingRecord } from "../_types";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { pickEditRequestType, useRequestStatus } from "../../_shared/use-request-status";

// BUG-098: 会社設定の発注点/安全在庫の承認が ON の時は、単位マスタと同じ「仮登録 → 申請 → 承認で有効」
export interface ReorderApprovalOptions {
  isWfEnabled?: boolean;
  applicantDepartmentSurrogateId?: string | null;
}

export function useItemReorderSettingForm(
  initialData: ItemReorderSettingRecord | null,
  canCreate: boolean,
  canUpdate: boolean,
  onSuccess: (msg: string) => void,
  onError: (msg: string) => void,
  { isWfEnabled = false, applicantDepartmentSurrogateId = null }: ReorderApprovalOptions = {},
) {
  const [itemId, setItemId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [reorderPoint, setReorderPoint] = useState<number>(0);
  const [safetyStock, setSafetyStock] = useState<number>(0);
  const [memo, setMemo] = useState("");

  useEffect(() => {
    if (initialData) {
      setItemId(initialData.itemId);
      setWarehouseId(initialData.warehouseId);
      setReorderPoint(initialData.reorderPoint);
      setSafetyStock(initialData.safetyStock);
      setMemo(initialData.memo || "");
    } else {
      setItemId("");
      setWarehouseId("");
      setReorderPoint(0);
      setSafetyStock(0);
      setMemo("");
    }
  }, [initialData]);

  // BUG-098: 編集中の設定の最新の申請の状態。承認待ち(PENDING)の間は編集できない(単位マスタと同じロック)
  // 申請の状態は編集中の設定の番号ごとに読むため、別の設定の状態が混ざらない
  const editingId = initialData?.id ?? null;
  const wfStatus = useRequestStatus(
    editingId && isWfEnabled
      ? `/api/workflow-tasks/request-status/${encodeURIComponent(editingId)}?targetType=master_item_reorder_settings`
      : null,
    "",
  );
  const isLocked = !!initialData && isWfEnabled && initialData.status === "temporary" && wfStatus === "PENDING";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((initialData && !canUpdate) || (!initialData && !canCreate)) {
      onError("この操作をする権限がありません");
      return;
    }
    if (isLocked) {
      onError("承認待ちのため変更できません");
      return;
    }
    try {
      const payload = {
        itemId,
        warehouseId,
        reorderPoint: Number(reorderPoint),
        safetyStock: Number(safetyStock),
        memo: memo.trim() === "" ? null : memo,
      };
      if (isWfEnabled) {
        // BUG-098: 新規は仮登録(状態はサーバーが決める)。変更は、変更後の値を本体に書かず、今の内容のまま状態だけ temporary にしてロックする
        // 仮登録のまま一度も承認されていない既存行は REGISTER として申請し直す(編集値を本体へ書き込む)
        const requestType: "UPDATE" | "REGISTER" = initialData
          ? await pickEditRequestType(
            initialData.status,
            `/api/workflow-tasks/request-status/${encodeURIComponent(initialData.id)}?targetType=master_item_reorder_settings`,
          )
          : "REGISTER";
        let targetId: string;
        if (initialData && requestType === "REGISTER") {
          await apiFetch(`/api/item-reorder-settings/${initialData.id}`, {
            method: "PUT",
            json: { ...payload, status: "temporary" },
            defaultErrorMessage: "マスタ本体への一時保存(仮登録)に失敗しました",
          });
          targetId = initialData.id;
        } else if (initialData) {
          await apiFetch(`/api/item-reorder-settings/${initialData.id}`, {
            method: "PUT",
            json: {
              itemId: initialData.itemId,
              warehouseId: initialData.warehouseId,
              reorderPoint: initialData.reorderPoint,
              safetyStock: initialData.safetyStock,
              memo: initialData.memo,
              status: "temporary",
            },
            defaultErrorMessage: "マスタ本体への一時保存(仮登録)に失敗しました",
          });
          targetId = initialData.id;
        } else {
          const created = await apiFetch<{ id: string }>("/api/item-reorder-settings/register", {
            method: "POST",
            json: payload,
            defaultErrorMessage: "マスタ本体への一時保存(仮登録)に失敗しました",
          });
          targetId = created.id;
        }
        await apiFetch("/api/approvals/request-update", {
          method: "POST",
          json: {
            targetType: "master_item_reorder_settings",
            targetId,
            requestType,
            payload: {
              ...payload,
              status: "active",
              // 既存行の申請: 承認・差戻し時に元の状態へ戻すため、申請前(読込時)の状態を残す
              ...(initialData ? { previousStatus: initialData.status } : {}),
            },
            applicantDepartmentSurrogateId,
            comment: requestType === "UPDATE" ? "発注点/安全在庫設定 変更申請" : "発注点/安全在庫設定 新規登録申請",
          },
          defaultErrorMessage: "承認の申請に失敗しました",
        });
        onSuccess(
          requestType === "UPDATE"
            ? "発注点/安全在庫設定の変更をワークフローへ申請しました(承認待ちロック)"
            : "発注点/安全在庫設定を仮登録し、承認を申請しました(承認待ち)",
        );
        return;
      }
      const url = initialData
        ? `/api/item-reorder-settings/${initialData.id}`
        : "/api/item-reorder-settings/register";
      await apiFetch(url, {
        method: initialData ? "PUT" : "POST",
        json: payload,
        defaultErrorMessage: "保存に失敗しました",
      });
      onSuccess(initialData ? "発注点/安全在庫設定を更新しました" : "発注点/安全在庫設定を登録しました");
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  return {
    itemId,
    setItemId,
    warehouseId,
    setWarehouseId,
    reorderPoint,
    setReorderPoint,
    safetyStock,
    setSafetyStock,
    memo,
    setMemo,
    handleSubmit,
    isLocked,
  };
}
