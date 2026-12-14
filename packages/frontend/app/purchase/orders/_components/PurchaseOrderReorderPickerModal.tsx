import React, { useMemo, useState } from "react";
import { Button } from "../../../_shared/ui/Button";
import { Modal } from "../../../_shared/ui/Modal";
import { DocumentPickerList } from "../../../_shared/ui/DocumentPickerList";
import { useDocumentPicker } from "../../../_shared/hooks/use-document-picker";
import { useOnDemandData } from "../../../_shared/data/use-on-demand-data";
import { PurchaseOrderPrefillData } from "../_types";
// 購買申請側のPurchaseOrderPickerModal.tsxと同じ過去発注データ構造を再利用する(型の重複定義を避ける)
import {
  SourcePurchaseOrderSummary,
  SourcePurchaseOrderItem,
} from "../../requisitions/_types";
import { todayJst } from "shared/date/jst-date";

interface PurchaseOrderReorderPickerModalProps {
  onClose: () => void;
  // requisitions/_components/PurchaseOrderPickerModal.tsxと同じ方針。この時点ではDBには
  // 一切書き込まない。フォームへ初期値を渡して確認・調整してもらい、実際の登録は通常の保存操作で行う
  onPrefill: (data: PurchaseOrderPrefillData) => void;
}

interface OrderItemSelectionState {
  checked: boolean;
  quantity: number;
}

// J-2-g: 承認機能が無効な場合、購買申請を経由せず過去の発注(納期遅延等)を選び直し、
// その明細を基に新規の発注下書きを直接作成できるようにする2ステップモーダル。
// requisitions/_components/PurchaseOrderPickerModal.tsx(発注→購買申請の再発注)と全く同じ設計を、
// 発注(PurchaseOrderPrefillData)向けに移植したもの
export function PurchaseOrderReorderPickerModal({
  onClose,
  onPrefill,
}: PurchaseOrderReorderPickerModalProps) {
  // BUG-162: 承認済みの発注の一覧(番号または件名で探し、発注日の新しい順に20件ずつ)
  const picker = useDocumentPicker<SourcePurchaseOrderSummary>({
    listUrl: "/api/purchase-orders?status=APPROVED",
    sortBy: "orderDate",
  });
  // 選んだ発注。選ぶと、その明細を読む(明細が読めるまで1つ目のステップのまま)
  const [selectedOrder, setSelectedOrder] =
    useState<SourcePurchaseOrderSummary | null>(null);
  const detail = useOnDemandData<{ items: SourcePurchaseOrderItem[] }>(
    selectedOrder ? `/api/purchase-orders/${selectedOrder.id}` : null,
  );
  const step = selectedOrder && detail.data && !detail.loading ? "PICK_ITEMS" : "PICK_ORDER";
  const orderItems = useMemo<SourcePurchaseOrderItem[]>(() => detail.data?.items || [], [detail.data]);
  // 利用者が変えたチェック・数量だけを持つ。初期値は発注の明細から決める
  const [selectionOverrides, setSelectionOverrides] = useState<
    Record<string, OrderItemSelectionState>
  >({});
  const selections = useMemo<Record<string, OrderItemSelectionState>>(
    () => ({
      ...Object.fromEntries(
        orderItems.map((item) => [item.id, { checked: true, quantity: item.quantity }]),
      ),
      ...selectionOverrides,
    }),
    [orderItems, selectionOverrides],
  );
  const [actionError, setActionError] = useState("");
  // 明細の読み込みの失敗は、読み終わってから出す(1つ目のステップに残す)
  const detailError =
    selectedOrder && detail.error && !detail.loading
      ? detail.error instanceof Error
        ? detail.error.message
        : "発注明細の取得に失敗しました"
      : "";
  const error = actionError || detailError;

  const handleSelectOrder = (order: SourcePurchaseOrderSummary) => {
    setActionError("");
    setSelectionOverrides({});
    // 同じ発注をもう一度選んだ時(前の読み込みが失敗した時)は、読み直す
    if (order.id === selectedOrder?.id) void detail.mutate();
    setSelectedOrder(order);
  };

  const toggleSelection = (itemId: string) => {
    setSelectionOverrides((prev) => ({
      ...prev,
      [itemId]: { ...selections[itemId], checked: !selections[itemId].checked },
    }));
  };

  const updateSelectionQuantity = (itemId: string, quantity: number) => {
    setSelectionOverrides((prev) => ({
      ...prev,
      [itemId]: { ...selections[itemId], quantity },
    }));
  };

  const handleConfirm = () => {
    if (!selectedOrder) return;
    setActionError("");

    const selectedItems = orderItems.filter(
      (item) => selections[item.id]?.checked,
    );
    if (selectedItems.length === 0) {
      setActionError("明細を1件以上選択してください");
      return;
    }

    const items = selectedItems.map((item) => ({
      itemId: item.itemId || "",
      itemName: item.itemName || "",
      inputType: (item.inputType === "DIRECT" ? "DIRECT" : "MASTER") as
        "MASTER" | "DIRECT",
      quantity: selections[item.id]?.quantity ?? item.quantity,
      unitPrice: item.unitPrice,
      memo: item.memo ?? null,
      unitCode: item.unitCode ?? null,
      taxCategoryCode: item.taxCategoryCode ?? null,
    }));

    onPrefill({
      title: `${selectedOrder.title || selectedOrder.id}の再発注`,
      partnerId: selectedOrder.partnerId,
      requestId: null,
      orderDate: todayJst(),
      items,
      projectId: selectedOrder.projectId,
    });
    onClose();
  };

  return (
    <Modal
      title={
        <>
          🔁 過去の発注から再発注を作成{" "}
          {step === "PICK_ITEMS" && selectedOrder
            ? `(${selectedOrder.id})`
            : ""}
        </>
      }
      size="2xl"
      onClose={onClose}
    >
      {error && (
        <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-xs font-bold rounded-lg shrink-0">
          ⚠️ {error}
        </div>
      )}

      {step === "PICK_ORDER" && (
        <div className="flex-1 overflow-y-auto space-y-3">
          <DocumentPickerList<SourcePurchaseOrderSummary>
            items={picker.items}
            toRow={(order) => ({
              id: order.id,
              title: order.title,
              partnerId: order.partnerId,
              date: order.orderDate ?? null,
              amount: order.totalAmount,
            })}
            onSelect={handleSelectOrder}
            keyword={picker.keyword}
            onKeywordChange={picker.setKeyword}
            loading={picker.loading}
            error={picker.error}
            page={picker.page}
            totalPages={picker.totalPages}
            total={picker.total}
            onPageChange={picker.setPage}
          />
        </div>
      )}

      {step === "PICK_ITEMS" && (
        <div className="flex-1 overflow-y-auto space-y-3">
          <div className="flex justify-between items-center">
            <p className="text-[11px] text-slate-700">
              選択した明細(数量は変更可能)を発注フォームへコピーします。まだ保存はされません。内容を確認・調整してから画面下部の保存操作で確定してください。
            </p>
            <button
              type="button"
              onClick={() => setSelectedOrder(null)}
              className="text-[11px] font-bold text-slate-800 hover:text-slate-800 shrink-0 ml-2"
            >
              ← 発注を選び直す
            </button>
          </div>
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b font-bold text-slate-800">
                <tr>
                  <th className="p-2 w-10 text-center">選択</th>
                  <th className="p-2">品目</th>
                  <th className="p-2 w-28">数量</th>
                  <th className="p-2 w-28 text-right">発注単価</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orderItems.map((item) => (
                  <tr
                    key={item.id}
                    className={selections[item.id]?.checked ? "" : "opacity-40"}
                  >
                    <td className="p-2 text-center">
                      <input
                        type="checkbox"
                        checked={selections[item.id]?.checked ?? false}
                        onChange={() => toggleSelection(item.id)}
                        className="cursor-pointer"
                      />
                    </td>
                    <td className="p-2 font-semibold text-slate-700">
                      {item.itemName || item.itemId}
                    </td>
                    <td className="p-2">
                      <input
                        type="number" step="any"
                        disabled={!selections[item.id]?.checked}
                        value={selections[item.id]?.quantity ?? item.quantity}
                        onChange={(e) =>
                          updateSelectionQuantity(
                            item.id,
                            Number(e.target.value),
                          )
                        }
                        className="w-full border border-slate-300 p-1 text-base sm:text-xs rounded bg-white text-slate-900 disabled:bg-slate-100"
                      />
                    </td>
                    <td className="p-2 text-right font-mono text-slate-700">
                      ¥{item.unitPrice.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {step === "PICK_ITEMS" && (
        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 border border-slate-300 text-slate-800 font-bold text-xs rounded hover:bg-slate-50 bg-white"
          >
            キャンセル
          </button>
          <Button size="sm" onClick={handleConfirm}>
            発注フォームへ内容をコピー
          </Button>
        </div>
      )}
    </Modal>
  );
}
