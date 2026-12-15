import type { PurchaseRecognitionItem, TaxCategoryLookup } from "../_types";
import type { ProductListRow } from "../../../_shared/types/master-rows";
import { roundTaxAmount } from "../../../_shared/tax-amounts";
import { useTaxRoundingMode } from "../../../_shared/app/use-tax-rounding-mode";
import type { usePurchaseRecognitionFormState } from "./usePurchaseRecognitionFormState";

// 明細行の編集・並べ替え・金額計算(小計・値引・税・合計)
export function usePurchaseRecognitionItems({
  state,
  taxCategories,
}: {
  state: ReturnType<typeof usePurchaseRecognitionFormState>;
  taxCategories: TaxCategoryLookup[];
}) {
  const { items, setItems } = state;

  const handleItemChange = (
    index: number,
    field: keyof PurchaseRecognitionItem,
    value: PurchaseRecognitionItem[keyof PurchaseRecognitionItem],
  ) => {
    const updated = [...items];
    const currentItem = { ...updated[index], [field]: value };

    updated[index] = currentItem;
    setItems(updated);
  };

  // マスタの品目を候補検索で選んだ時(解除は null)。選んだ行の名前・単位・税区分を既定にする(PERF-13)
  const handleItemMasterSelect = (index: number, row: ProductListRow | null) => {
    const updated = [...items];
    const currentItem = { ...updated[index], itemId: row?.id ?? "" };
    if (row) {
      currentItem.itemName = row.name;
      currentItem.unitCode = row.baseUnitCode || "";
      currentItem.taxCategoryCode = row.taxCategoryCode || "";
    }
    updated[index] = currentItem;
    setItems(updated);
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

  const calcDiscountTotal = () =>
    items.reduce((sum, item) => {
      const amount = (item.quantity || 0) * (item.unitPrice || 0);
      return amount < 0 ? sum + amount : sum;
    }, 0);
  const calcGrossSubTotal = () =>
    items.reduce((sum, item) => {
      const amount = (item.quantity || 0) * (item.unitPrice || 0);
      return amount >= 0 ? sum + amount : sum;
    }, 0);
  const calcSubTotal = () => calcGrossSubTotal() + calcDiscountTotal();

  // BUG-042: 消費税の端数処理(会社設定)
  const taxRoundingMode = useTaxRoundingMode();

  const calcTaxBreakdown = () => {
    const buckets = {
      rate10: { excl: 0, tax: 0 },
      rate8: { excl: 0, tax: 0 },
      rate0: { excl: 0, tax: 0 },
    };
    for (const item of items) {
      const amount = (item.quantity || 0) * (item.unitPrice || 0);
      const rate = item.taxCategoryCode
        ? (taxCategories.find((t) => t.code === item.taxCategoryCode)?.taxRate ?? 0.1)
        : 0.1;
      const bucket =
        Math.abs(rate - 0.1) < 1e-9 ? "rate10" : Math.abs(rate - 0.08) < 1e-9 ? "rate8" : "rate0";
      buckets[bucket].excl += amount;
    }
    // BUG-042: 税率ごとに1回、会社設定の方法で端数処理する(保存時の Backend の計算と同じ)
    buckets.rate10.tax = roundTaxAmount(buckets.rate10.excl, 0.1, taxRoundingMode);
    buckets.rate8.tax = roundTaxAmount(buckets.rate8.excl, 0.08, taxRoundingMode);
    buckets.rate0.tax = 0;
    return buckets;
  };
  const calcTax = () => {
    const b = calcTaxBreakdown();
    return b.rate10.tax + b.rate8.tax + b.rate0.tax;
  };
  const calcTotal = () => calcSubTotal() + calcTax();

  return {
    handleItemChange,
    handleItemMasterSelect,
    handleItemTypeChange,
    handleAddItemRow,
    handleRemoveItemRow,
    handleMoveItemUp,
    handleMoveItemDown,
    calcSubTotal,
    calcGrossSubTotal,
    calcDiscountTotal,
    calcTax,
    calcTaxBreakdown,
    calcTotal,
  };
}
