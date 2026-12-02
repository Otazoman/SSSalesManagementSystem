import { useState } from "react";
import { SalesInvoiceItem, ProductMaster } from "../_types";

interface UseSalesInvoiceItemsProps {
  partnerId: string;
  products: ProductMaster[];
  fetchSpecialPrice: (partnerId: string, prodID: string, quantity: number) => Promise<number | null>;
}

/**
 * 売上の明細行(品目・数量・単価・受注明細との紐づけ)の状態と行の操作。
 * 品目・数量を変えたときの単価の取得(BUG-054)もここで行う。
 */
export function useSalesInvoiceItems({ partnerId, products, fetchSpecialPrice }: UseSalesInvoiceItemsProps) {
  const [items, setItems] = useState<SalesInvoiceItem[]>([]);

  // BUG-054: 入力した品目・数量はその場で反映し(単価の取得を待たない)、単価の取得結果は、応答が返った時点で
  // その明細の品目・数量が変わっていない場合だけ反映する。以前は単価の取得を待ってから入力前の明細一覧を元に
  // 上書きしていたため、続けて入力すると、後から返った古い入力への応答で数量が戻ることがあった
  const handleItemChange = async (
    index: number,
    field: keyof SalesInvoiceItem,
    value: SalesInvoiceItem[keyof SalesInvoiceItem],
  ) => {
    const currentItem = { ...items[index], [field]: value };
    const needsPrice =
      currentItem.inputType === "MASTER" && (field === "itemId" || field === "quantity");
    if (needsPrice && field === "quantity") currentItem.quantity = Number(value);
    if (needsPrice && field === "itemId") {
      const prod = products.find((p) => p.id === value);
      if (prod) {
        currentItem.itemName = prod.name;
        currentItem.unitCode = prod.baseUnitCode || "";
        currentItem.taxCategoryCode = prod.taxCategoryCode || "";
      }
    }
    setItems((prev) => prev.map((item, i) => (i === index ? currentItem : item)));

    const targetItemId = currentItem.itemId;
    if (!needsPrice || !targetItemId) return;
    const targetQuantity = currentItem.quantity;

    let priceToApply = 0;
    const specialPriceVal = await fetchSpecialPrice(partnerId, targetItemId, targetQuantity);
    if (specialPriceVal !== null) {
      priceToApply = specialPriceVal;
    } else {
      const originalProd = products.find((p) => p.id === targetItemId);
      if (originalProd) priceToApply = originalProd.price ?? 0;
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
        sourceOrderItemId: null,
      },
    ]);
  };

  const handleRemoveItemRow = (index: number) => {
    const updated = [...items];
    updated.splice(index, 1);
    setItems(updated);
  };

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
    handleItemChange,
    handleItemTypeChange,
    handleAddItemRow,
    handleRemoveItemRow,
    handleMoveItemUp,
    handleMoveItemDown,
  };
}

export type SalesInvoiceFormItems = ReturnType<typeof useSalesInvoiceItems>;
