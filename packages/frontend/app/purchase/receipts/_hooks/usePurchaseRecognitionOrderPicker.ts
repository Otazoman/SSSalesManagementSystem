import type {
  OrderItemProgress,
  ProductMaster,
  PurchaseRecognitionItem,
} from "../_types";
import type { usePurchaseRecognitionFormState } from "./usePurchaseRecognitionFormState";

// 「発注から選択」ピッカーの開閉と、選ばれた発注明細の取り込み
export function usePurchaseRecognitionOrderPicker({
  state,
  products,
  handlePartnerChange,
}: {
  state: ReturnType<typeof usePurchaseRecognitionFormState>;
  products: ProductMaster[];
  handlePartnerChange: (newPartnerId: string) => void;
}) {
  const {
    partnerId,
    recognitionTitle,
    items,
    setOrderId,
    setProjectId,
    setRecognitionTitle,
    setItems,
    setShowOrderPicker,
  } = state;

  // Item10: 「発注から選択」ピッカーを開く(発注検索・明細取得自体はモーダル側が行う)
  const openOrderPicker = () => {
    setShowOrderPicker(true);
  };

  // ピッカーで選択された発注・明細(数量入力込み)を、現在の明細一覧へ追加する。
  // BUG-050: 取引先を発注の仕入先に切り替える。別の仕入先の発注明細が既に入っている場合は
  // 追加せず、ピッカーに表示する理由を返す(1つの仕入に複数の仕入先の発注は混在できない)
  const applyOrderSelection = (
    targetOrderId: string,
    selections: Array<{ progress: OrderItemProgress; quantity: number }>,
    orderProjectId?: string | null,
    orderPartnerId?: string | null,
    orderTitle?: string | null,
  ): string | undefined => {
    if (orderPartnerId && orderPartnerId !== partnerId && items.some((item) => !!item.sourceOrderItemId)) {
      return "別の仕入先の発注明細が既に入っているため、この発注は追加できません(1つの仕入には同じ仕入先の発注だけをまとめられます)";
    }
    const newItems: PurchaseRecognitionItem[] = selections
      .filter((s) => s.quantity > 0)
      .map((s) => ({
        itemId: s.progress.itemId || "",
        itemName: s.progress.itemName || "",
        inputType: s.progress.itemId && products.some((p) => p.id === s.progress.itemId) ? "MASTER" : "DIRECT",
        quantity: s.quantity,
        unitPrice: s.progress.unitPrice,
        unitCode: s.progress.unitCode || "",
        taxCategoryCode: s.progress.taxCategoryCode || "",
        accountCode: s.progress.accountCode || null,
        sourceOrderItemId: s.progress.sourceOrderItemId,
      }));

    setOrderId(targetOrderId);
    // 対象検収は仕入先ごとの記録のため、仕入先が変わる場合は選択をクリアする(handlePartnerChangeと同じ)
    if (orderPartnerId) handlePartnerChange(orderPartnerId);
    if (orderProjectId) setProjectId(orderProjectId);
    // BUG-117: 件名が空なら、発注の件名を引き継ぐ(入力済みの件名は変えない)
    if (orderTitle && !recognitionTitle.trim()) setRecognitionTitle(orderTitle);
    setItems((prev) => {
      const withoutEmptyFirstRow = prev.length === 1 && !prev[0].itemId ? [] : prev;
      return [...withoutEmptyFirstRow, ...newItems];
    });
    setShowOrderPicker(false);
  };

  return { openOrderPicker, applyOrderSelection };
}
