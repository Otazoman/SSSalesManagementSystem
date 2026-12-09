import React, { useMemo, useState } from "react";
import { Button } from "../../../_shared/ui/Button";
import { Modal } from "../../../_shared/ui/Modal";
import { useOnDemandData } from "../../../_shared/data/use-on-demand-data";
import { ApiListResponse } from "../../../_shared/api/response-types";
import {
  SourceSalesOrderSummary,
  SourceSalesOrderItem,
  PurchaseRequisitionPrefillData,
} from "../_types";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";

interface SalesOrderPickerModalProps {
  onClose: () => void;
  // sales/orders/_components/QuotePickerModal.tsxと同じ方針。この時点ではDBには一切書き込まない。
  // フォームへ初期値を渡して確認・調整してもらい、実際の登録は通常の保存操作で行う
  onPrefill: (data: PurchaseRequisitionPrefillData) => void;
}

interface BackorderItemSelectionState {
  checked: boolean;
  quantity: number;
}

// Item9設計確定・Phase4: 起票トリガー②(受注紐付け)。受注の欠品(backorderedQuantity>0)明細から
// 購買申請を起票する2ステップモーダル。QuotePickerModal.tsx(見積→受注)と同じ設計
export function SalesOrderPickerModal({
  onClose,
  onPrefill,
}: SalesOrderPickerModalProps) {
  const [search, setSearch] = useState("");
  // BUG-031: 入力のたびに検索しないよう、少し待ってから検索する
  const debouncedSearch = useDebouncedValue(search);
  // REQ-005: 欠品の明細だけを出すか、受注のすべての明細を出すか(直送など、欠品でなくても受注から作れるように)
  const [itemScope, setItemScope] = useState<"BACKORDER" | "ALL">("BACKORDER");
  // REQ-005: 直送(仕入先から得意先へ直接納品)。受注を1件選んだ時だけ指定できる
  const [isDirectShipment, setIsDirectShipment] = useState(false);
  // 承認済みの受注の一覧。開くたび・検索語・欠品の絞り込みが変わるたびに読む
  const list = useOnDemandData<SourceSalesOrderSummary[] | ApiListResponse<SourceSalesOrderSummary>>(
    `/api/sales-orders?status=APPROVED${itemScope === "BACKORDER" ? "&hasBackorder=true" : ""}${debouncedSearch ? `&title=${encodeURIComponent(debouncedSearch)}` : ""}`,
    {
      onError: (err) => console.error("受注一覧の取得に失敗しました", err),
    },
  );
  const orders: SourceSalesOrderSummary[] =
    list.data === undefined ? [] : Array.isArray(list.data) ? list.data : list.data.data;
  const loading = list.loading;
  // Item9 Phase6: 受注を指定せず、承認済み受注を横断した欠品明細をそのままステップ2へ流し込む(trueの場合)
  const [isAggregateMode, setIsAggregateMode] = useState(false);
  // 選んだ受注。選ぶと、その明細を読む
  const [selectedOrder, setSelectedOrder] = useState<SourceSalesOrderSummary | null>(null);
  const orderDetail = useOnDemandData<{ items: SourceSalesOrderItem[] }>(
    !isAggregateMode && selectedOrder ? `/api/sales-orders/${selectedOrder.id}` : null,
  );
  // 全受注の欠品明細(Item9 Phase6)。ボタンを押した時に読む
  const aggregateDetail = useOnDemandData<SourceSalesOrderItem[]>(
    isAggregateMode ? "/api/sales-orders/backordered-items" : null,
  );
  const aggregateLoading = isAggregateMode && aggregateDetail.loading;
  // 明細が読めたら2つ目のステップへ移る(読み込み中・失敗時は1つ目のステップのまま)
  const itemsReady = isAggregateMode
    ? aggregateDetail.data !== undefined && !aggregateDetail.loading
    : selectedOrder !== null && orderDetail.data !== undefined && !orderDetail.loading;
  const step = itemsReady ? "PICK_ITEMS" : "PICK_ORDER";
  const backorderedItems = useMemo<SourceSalesOrderItem[]>(
    () =>
      isAggregateMode
        ? (aggregateDetail.data ?? [])
        : (orderDetail.data?.items || []).filter(
            (item) => itemScope === "ALL" || (item.backorderedQuantity || 0) > 0,
          ),
    [isAggregateMode, aggregateDetail.data, orderDetail.data, itemScope],
  );
  // 利用者が変えたチェック・数量だけを持つ。初期値は受注・欠品の明細から決める
  const [selectionOverrides, setSelectionOverrides] = useState<
    Record<string, BackorderItemSelectionState>
  >({});
  const selections = useMemo<Record<string, BackorderItemSelectionState>>(
    () => ({
      ...Object.fromEntries(
        backorderedItems.map((item): [string, BackorderItemSelectionState] => [
          item.id,
          {
            checked: true,
            // REQ-005: 欠品があれば欠品数量、無ければ受注数量を初期値にする(全受注の欠品は欠品数量)
            quantity: isAggregateMode
              ? item.backorderedQuantity
              : (item.backorderedQuantity || 0) > 0
                ? item.backorderedQuantity
                : item.quantity,
          },
        ]),
      ),
      ...selectionOverrides,
    }),
    [backorderedItems, isAggregateMode, selectionOverrides],
  );
  const [actionError, setActionError] = useState("");
  // 読み込みの失敗・明細の0件の案内は、読み終わってから出す
  const loadFailure = isAggregateMode ? aggregateDetail : selectedOrder ? orderDetail : null;
  const loadErrorMessage =
    loadFailure && loadFailure.error !== undefined && !loadFailure.loading
      ? loadFailure.error instanceof Error
        ? loadFailure.error.message
        : isAggregateMode
          ? "欠品明細一覧の取得に失敗しました"
          : "受注明細の取得に失敗しました"
      : "";
  const emptyMessage =
    step === "PICK_ITEMS" && backorderedItems.length === 0
      ? isAggregateMode
        ? "現在、欠品(引当不足)の明細はありません"
        : itemScope === "ALL"
          ? "この受注には明細がありません"
          : "この受注には欠品(引当不足)の明細がありません"
      : "";
  const error = actionError || loadErrorMessage || emptyMessage;

  const handleSelectOrder = (order: SourceSalesOrderSummary) => {
    setActionError("");
    setSelectionOverrides({});
    setIsAggregateMode(false);
    setIsDirectShipment(false);
    // 同じ受注をもう一度選んだ時(前の読み込みが失敗した時)は、読み直す
    if (order.id === selectedOrder?.id) void orderDetail.mutate();
    setSelectedOrder(order);
  };

  // Item9 Phase6: 受注を指定せず、承認済み受注を横断した欠品明細をそのままステップ2へ流し込む
  const handleLoadAggregate = () => {
    setActionError("");
    setSelectionOverrides({});
    setSelectedOrder(null);
    setIsDirectShipment(false);
    // 前の読み込みが失敗していた時は、読み直す
    if (isAggregateMode) void aggregateDetail.mutate();
    setIsAggregateMode(true);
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
    if (!isAggregateMode && !selectedOrder) return;
    setActionError("");

    const selectedItems = backorderedItems.filter(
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
      quantity: selections[item.id]?.quantity ?? item.backorderedQuantity,
      estimatedUnitPrice: item.unitPrice,
      memo: item.memo ?? null,
      unitCode: item.unitCode ?? null,
      taxCategoryCode: item.taxCategoryCode ?? null,
      // Phase1で追加済みのトレーサビリティ列。どの受注明細の欠品調達かをここで確定させる
      salesOrderItemId: item.id,
    }));

    if (isAggregateMode) {
      // Item9 Phase6: 選択明細が複数受注にまたがりうるため、由来する受注IDの重複無し一覧をメモへ記録する
      const sourceOrderIds = Array.from(
        new Set(
          selectedItems
            .map((item) => item.salesOrderId)
            .filter((id): id is string => !!id),
        ),
      );
      onPrefill({
        title: `欠品調達(受注${sourceOrderIds.length}件)`,
        memo: `(受注 ${sourceOrderIds.join(", ")} の欠品調達)`,
        items,
      });
      onClose();
      return;
    }

    onPrefill({
      title: `${selectedOrder!.title || selectedOrder!.id}${itemScope === "ALL" ? "の調達" : "の欠品調達"}`,
      memo: `(受注 ${selectedOrder!.id} ${itemScope === "ALL" ? "からの調達" : "の欠品調達"})`,
      isDirectShipment,
      directSalesOrderId: isDirectShipment ? selectedOrder!.id : null,
      items,
    });
    onClose();
  };

  return (
    <Modal
      title={
        <>
          {step === "PICK_ITEMS" && isAggregateMode
            ? "🚨 全受注の欠品から購買申請を作成"
            : "🔗 受注から購買申請を作成"}{" "}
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
          <div
            role="radiogroup"
            aria-label="明細の範囲"
            className="flex gap-4 text-xs font-bold text-slate-800"
          >
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="itemScope"
                checked={itemScope === "BACKORDER"}
                onChange={() => setItemScope("BACKORDER")}
              />
              欠品のみ
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="itemScope"
                checked={itemScope === "ALL"}
                onChange={() => setItemScope("ALL")}
              />
              すべての明細(直送など)
            </label>
          </div>
          {itemScope === "BACKORDER" && (
          <button
            type="button"
            onClick={() => handleLoadAggregate()}
            disabled={aggregateLoading}
            className="w-full text-left px-3 py-2.5 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors text-xs font-bold text-amber-800 disabled:opacity-50"
          >
            🚨{" "}
            {aggregateLoading
              ? "読み込み中..."
              : "受注を指定せず、欠品明細をすべてまとめて表示"}
          </button>
          )}
          <input
            type="text"
            placeholder="件名で絞り込み検索..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900 placeholder-slate-500 focus:border-indigo-600 focus:outline-none"
          />
          {loading ? (
            <p className="text-xs text-slate-600 text-center py-6">
              読み込み中...
            </p>
          ) : orders.length === 0 ? (
            <p className="text-xs text-slate-600 text-center py-6">
              {itemScope === "ALL"
                ? "承認済みの受注が見つかりません。"
                : "欠品(引当不足)のある承認済み受注が見つかりません。"}
            </p>
          ) : (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-hidden">
              {orders.map((order) => (
                <button
                  type="button"
                  key={order.id}
                  onClick={() => handleSelectOrder(order)}
                  className="w-full text-left px-3 py-2.5 hover:bg-indigo-50/50 transition-colors flex justify-between items-center text-xs"
                >
                  <div>
                    <span className="font-mono font-bold text-indigo-600">
                      {order.id}
                    </span>
                    <span className="ml-2 font-semibold text-slate-700">
                      {order.title || "(件名なし)"}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {step === "PICK_ITEMS" && (
        <div className="flex-1 overflow-y-auto space-y-3">
          <div className="flex justify-between items-center">
            <p className="text-[11px] text-slate-600">
              選んだ明細(数量は変更可能)を購買申請フォームへコピーします。まだ保存はされません。内容を確認・調整してから画面下部の保存操作で確定してください。
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedOrder(null);
                setIsAggregateMode(false);
              }}
              className="text-[11px] font-bold text-slate-800 hover:text-slate-900 shrink-0 ml-2"
            >
              {isAggregateMode ? "← 選び直す" : "← 受注を選び直す"}
            </button>
          </div>
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b font-bold text-slate-700">
                <tr>
                  <th className="p-2 w-10 text-center">選択</th>
                  {isAggregateMode && <th className="p-2 w-32">受注</th>}
                  <th className="p-2">品目</th>
                  <th className="p-2 w-28 text-right">受注数量(欠品)</th>
                  <th className="p-2 w-28">調達数量</th>
                  <th className="p-2 w-28 text-right">受注単価</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {backorderedItems.map((item) => (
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
                    {isAggregateMode && (
                      <td className="p-2 font-mono text-[11px] text-indigo-600">
                        {item.salesOrderId}
                        {item.salesOrderTitle ? (
                          <span className="block text-slate-700 font-sans">
                            {item.salesOrderTitle}
                          </span>
                        ) : null}
                      </td>
                    )}
                    <td className="p-2 font-semibold text-slate-700">
                      {item.itemName || item.itemId}
                    </td>
                    <td className="p-2 text-right font-mono text-slate-700">
                      {item.quantity}
                      {(item.backorderedQuantity || 0) > 0 && (
                        <span className="text-red-700">
                          ({item.backorderedQuantity})
                        </span>
                      )}
                    </td>
                    <td className="p-2">
                      <input
                        type="number" step="any"
                        disabled={!selections[item.id]?.checked}
                        value={
                          selections[item.id]?.quantity ??
                          item.backorderedQuantity
                        }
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
                      ¥{item.unitPrice.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!isAggregateMode && (
            <label className="flex items-start gap-2 p-2.5 border border-slate-200 rounded-lg text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={isDirectShipment}
                onChange={(e) => setIsDirectShipment(e.target.checked)}
                className="mt-0.5 cursor-pointer"
              />
              <span>
                <span className="font-bold">直送にする</span>
                <span className="block text-slate-600">
                  仕入先から得意先へ直接納品します。この購買申請から発注を作る時に、直送の指定と受注の得意先・納品先を引き継ぎます。
                </span>
              </span>
            </label>
          )}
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
          <Button
            size="sm"
            onClick={handleConfirm}
            disabled={backorderedItems.length === 0}
          >
            購買申請フォームへ内容をコピー
          </Button>
        </div>
      )}
    </Modal>
  );
}
