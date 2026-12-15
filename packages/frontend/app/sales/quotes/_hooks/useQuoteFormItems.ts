import { useRef, useState } from "react";
import { QuoteItem } from "../_types";
import type { ProductListRow } from "../../../_shared/types/master-rows";
import { loadProductRow } from "../../_lib/master-lookups";

interface UseQuoteFormItemsProps {
  customerId: string;
  fetchSpecialPrice: (
    custID: string,
    prodID: string,
    quantity: number,
  ) => Promise<number | null>;
}

/**
 * 見積の明細行の状態と、行の追加・削除・並び替え・種別変更。
 * 品目・数量を変えたときの単価の取得(BUG-054)は handleItemChange で行う。
 */
export function useQuoteFormItems({
  customerId,
  fetchSpecialPrice,
}: UseQuoteFormItemsProps) {
  const [items, setItems] = useState<QuoteItem[]>([]);
  // 候補検索で選んだ品目の行(標準売価などを使うため)。選んだ時に覚え、それ以外は id で読む(findProductRow)
  const pickedProductsRef = useRef(new Map<string, ProductListRow>());
  const findProductRow = async (id: string): Promise<ProductListRow | null> => {
    const picked = pickedProductsRef.current.get(id);
    if (picked) return picked;
    return loadProductRow(id);
  };

  // BUG-054: 入力した品目・数量はその場で反映し(単価の取得を待たない)、単価の取得結果は、応答が返った時点で
  // その明細の品目・数量が変わっていない場合だけ反映する。以前は単価の取得を待ってから入力前の明細一覧を元に
  // 上書きしていたため、続けて入力すると、後から返った古い入力への応答で数量が戻ることがあった
  // product: 候補検索で選んだ品目の行(品目を選んだ時だけ渡す。名前・単位・税区分・標準売価に使う)
  const handleItemChange = async (
    index: number,
    field: keyof QuoteItem,
    value: QuoteItem[keyof QuoteItem],
    product?: ProductListRow | null,
  ) => {
    const currentItem = { ...items[index], [field]: value };
    const needsPrice =
      currentItem.inputType === "MASTER" && (field === "itemId" || field === "quantity");
    if (needsPrice && field === "quantity") currentItem.quantity = Number(value);
    if (needsPrice && field === "itemId" && product && product.id === value) {
      pickedProductsRef.current.set(product.id, product);
      currentItem.itemName = product.name;
      currentItem.unitCode = product.baseUnitCode || "";
      currentItem.taxCategoryCode = product.taxCategoryCode || "";
    }
    setItems((prev) => prev.map((item, i) => (i === index ? currentItem : item)));

    const targetItemId = currentItem.itemId;
    if (!needsPrice || !targetItemId) return;
    const targetQuantity = currentItem.quantity;

    let priceToApply = 0;
    const specialPriceVal = await fetchSpecialPrice(customerId, targetItemId, targetQuantity);
    if (specialPriceVal !== null) {
      priceToApply = specialPriceVal;
    } else {
      const originalProd = await findProductRow(targetItemId);
      if (originalProd) priceToApply = originalProd.standardSalesPrice ?? 0;
    }

    setItems((prev) =>
      prev.map((item, i) =>
        i === index &&
        item.inputType === "MASTER" &&
        item.itemId === targetItemId &&
        item.quantity === targetQuantity
          ? { ...item, unitPrice: priceToApply }
          : item,
      ),
    );
  };

  const handleItemTypeChange = (index: number, type: "MASTER" | "DIRECT") => {
    const updated = [...items];
    updated[index] = {
      ...updated[index],
      inputType: type,
      itemId: "",
      itemName: "",
      unitPrice: 0,
      unitCode: "",
      taxCategoryCode: "",
    };
    setItems(updated);
  };

  const handleAddItemRow = () => {
    setItems([
      ...items,
      {
        itemId: "",
        itemName: "",
        inputType: "MASTER",
        quantity: 1,
        unitPrice: 0,
        unitCode: "",
        taxCategoryCode: "",
      },
    ]);
  };

  const handleRemoveItemRow = (index: number) => {
    const updated = [...items];
    updated.splice(index, 1);
    setItems(updated);
  };

  // 明細行の並び順変更(sortOrderはバックエンド側で配列インデックスから自動算出されるため、
  // ここで配列の並びを入れ替えるだけで保存時に反映される)
  const handleMoveItemUp = (index: number) => {
    if (index <= 0) return;
    const updated = [...items];
    [updated[index - 1], updated[index]] = [updated[index], updated[index - 1]];
    setItems(updated);
  };

  const handleMoveItemDown = (index: number) => {
    if (index >= items.length - 1) return;
    const updated = [...items];
    [updated[index], updated[index + 1]] = [updated[index + 1], updated[index]];
    setItems(updated);
  };

  return {
    items,
    setItems,
    findProductRow,
    handleItemChange,
    handleItemTypeChange,
    handleAddItemRow,
    handleRemoveItemRow,
    handleMoveItemUp,
    handleMoveItemDown,
  };
}

export type QuoteFormItems = ReturnType<typeof useQuoteFormItems>;
