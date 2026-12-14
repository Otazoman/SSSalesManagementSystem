import React, { useMemo, useState } from "react";
import { Button } from "../../../_shared/ui/Button";
import { Modal } from "../../../_shared/ui/Modal";
import { DocumentPickerList } from "../../../_shared/ui/DocumentPickerList";
import { useDocumentPicker } from "../../../_shared/hooks/use-document-picker";
import { useOnDemandData } from "../../../_shared/data/use-on-demand-data";
import {
  SourceRequisitionSummary,
  SourceRequisitionItem,
  PurchaseOrderPrefillData,
} from "../_types";
import { todayJst } from "shared/date/jst-date";
import { fetchDirectShipmentPlace } from "../_hooks/direct-shipment-place";

interface PurchaseRequisitionPickerModalProps {
  onClose: () => void;
  // sales/orders/_components/QuotePickerModal.tsxと同じ方針。この時点ではDBには一切書き込まない。
  // フォームへ初期値を渡して確認・調整してもらい、実際の登録は通常の保存操作で行う
  onPrefill: (data: PurchaseOrderPrefillData) => void;
}

interface RequisitionItemSelectionState {
  checked: boolean;
  quantity: number;
}

// Item9設計確定: 承認済み(APPROVED)の購買申請を起点に発注を作成する2ステップモーダル。
// ステップ1で購買申請を選び、ステップ2で「全体コピー」または「明細を選んで一部数量のみコピー」を選ぶ。
// QuotePickerModal.tsx(見積→受注)と同じ設計
export function PurchaseRequisitionPickerModal({
  onClose,
  onPrefill,
}: PurchaseRequisitionPickerModalProps) {
  // BUG-162: 承認済みの購買申請の一覧(番号または件名で探し、作成日時の新しい順に20件ずつ)
  const picker = useDocumentPicker<SourceRequisitionSummary>({
    listUrl: "/api/purchase-requisitions?status=APPROVED",
    sortBy: "createdAt",
  });
  // 選んだ購買申請。選ぶと、その明細を読む(明細が読めるまで1つ目のステップのまま)
  const [selectedRequisition, setSelectedRequisition] =
    useState<SourceRequisitionSummary | null>(null);
  const detail = useOnDemandData<{
    items: SourceRequisitionItem[];
    isDirectShipment?: boolean;
    directSalesOrderId?: string | null;
  }>(selectedRequisition ? `/api/purchase-requisitions/${selectedRequisition.id}` : null);
  const step = selectedRequisition && detail.data && !detail.loading ? "PICK_ITEMS" : "PICK_REQUISITION";
  const requisitionItems = useMemo<SourceRequisitionItem[]>(() => detail.data?.items || [], [detail.data]);
  // REQ-005: 購買申請の直送の指定は、発注に引き継ぐ
  const directSalesOrderId =
    detail.data?.isDirectShipment && detail.data.directSalesOrderId
      ? detail.data.directSalesOrderId
      : null;
  // 利用者が変えたチェック・数量だけを持つ。初期値は購買申請の明細から決める
  const [selectionOverrides, setSelectionOverrides] = useState<
    Record<string, RequisitionItemSelectionState>
  >({});
  const selections = useMemo<Record<string, RequisitionItemSelectionState>>(
    () => ({
      ...Object.fromEntries(
        requisitionItems.map((item) => [item.id, { checked: true, quantity: item.quantity }]),
      ),
      ...selectionOverrides,
    }),
    [requisitionItems, selectionOverrides],
  );
  const [actionError, setActionError] = useState("");
  // 明細の読み込みの失敗は、読み終わってから出す(1つ目のステップに残す)
  const detailError =
    selectedRequisition && detail.error && !detail.loading
      ? detail.error instanceof Error
        ? detail.error.message
        : "購買申請明細の取得に失敗しました"
      : "";
  const error = actionError || detailError;

  const handleSelectRequisition = (requisition: SourceRequisitionSummary) => {
    setActionError("");
    setSelectionOverrides({});
    // 同じ購買申請をもう一度選んだ時(前の読み込みが失敗した時)は、読み直す
    if (requisition.id === selectedRequisition?.id) void detail.mutate();
    setSelectedRequisition(requisition);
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

  const handleConfirm = async () => {
    if (!selectedRequisition) return;
    setActionError("");

    const selectedItems = requisitionItems.filter(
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
      unitPrice: item.estimatedUnitPrice,
      memo: item.memo ?? null,
      unitCode: item.unitCode ?? null,
      taxCategoryCode: item.taxCategoryCode ?? null,
      // 表示用トレーサビリティ(どの購買申請明細に由来するか)
      purchaseRequestItemId: item.id,
      // BUG-116: 受注明細とのつながりも引き継ぐ(直送完了・出荷の判定に使う)
      salesOrderItemId: item.salesOrderItemId ?? null,
    }));

    let deliveryPlace: string | null = null;
    // REQ-009: 納品場所の所在地
    let deliveryPlaceAddress: string | null = null;
    if (directSalesOrderId) {
      try {
        const place = await fetchDirectShipmentPlace(directSalesOrderId);
        deliveryPlace = place.name;
        deliveryPlaceAddress = place.address || null;
      } catch (err) {
        console.error("直送先(受注の得意先・納品先)の取得に失敗しました", err);
        deliveryPlace = "直送";
      }
    }
    onPrefill({
      title: selectedRequisition.title,
      partnerId: selectedRequisition.partnerId,
      requestId: selectedRequisition.id,
      orderDate: todayJst(),
      items,
      projectId: selectedRequisition.projectId,
      isDirectShipment: directSalesOrderId !== null,
      directSalesOrderId,
      deliveryPlace,
      deliveryPlaceAddress,
      transactionType: selectedRequisition.requestType === "PREPAYMENT" ? "ADVANCE" : "NORMAL",
    });
    onClose();
  };

  return (
    <Modal
      title={
        <>
          📝 購買申請から発注を作成{" "}
          {step === "PICK_ITEMS" && selectedRequisition
            ? `(${selectedRequisition.id})`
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

      {step === "PICK_REQUISITION" && (
        <div className="flex-1 overflow-y-auto space-y-3">
          <DocumentPickerList<SourceRequisitionSummary>
            items={picker.items}
            toRow={(requisition) => ({
              id: requisition.id,
              title: requisition.title,
              partnerId: requisition.partnerId,
              date: requisition.createdAt ?? null,
              amount: requisition.totalAmount,
            })}
            onSelect={handleSelectRequisition}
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
            <p className="text-[11px] text-slate-600">
              選択した明細(数量は変更可能)を発注フォームへコピーします。まだ保存はされません。内容を確認・調整してから画面下部の保存操作で確定してください。
            </p>
            <button
              type="button"
              onClick={() => setSelectedRequisition(null)}
              className="text-[11px] font-bold text-slate-800 hover:text-slate-900 shrink-0 ml-2"
            >
              ← 購買申請を選び直す
            </button>
          </div>
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b font-bold text-slate-700">
                <tr>
                  <th className="p-2 w-10 text-center">選択</th>
                  <th className="p-2">品目</th>
                  <th className="p-2 w-28">数量</th>
                  <th className="p-2 w-28 text-right">見積単価</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {requisitionItems.map((item) => (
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
                    <td className="p-2 text-right font-mono text-slate-600">
                      ¥{item.estimatedUnitPrice.toLocaleString()}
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
            className="px-3 py-1.5 border border-slate-300 bg-white text-slate-800 font-bold text-xs rounded hover:bg-slate-50"
          >
            キャンセル
          </button>
          <Button size="sm" onClick={() => void handleConfirm()}>
            発注フォームへ内容をコピー
          </Button>
        </div>
      )}
    </Modal>
  );
}
