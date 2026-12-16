import { useCallback } from "react";
import { PurchaseOrderItemRecord, ItemMaster } from "../_types";
import { parseDeliveryDateText, applyDeliveryDateTextToItems } from "./parse-delivery-date-text";
import { useTaxRoundingMode } from "../../../_shared/app/use-tax-rounding-mode";
import {
  computeDiscountTotal,
  computeGrossSubTotal,
  computeTaxBreakdown,
  computeTaxTotal,
} from "../../../_shared/documents/compute-document-amounts";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { PurchaseOrderForm } from "./usePurchaseOrderForm";
import type { PurchaseOrderMasters } from "./usePurchaseOrderMasters";

export function usePurchaseOrderItems({
  form,
  masters,
}: {
  form: PurchaseOrderForm;
  masters: PurchaseOrderMasters;
}) {
  const { items, setItems, partnerId, setPartnerId, deliveryDate, setDeliveryDate } = form;
  const { taxCategories } = masters;

  const addItemRow = useCallback(() => {
    setItems((prev) => [
      ...prev,
      {
        itemId: "",
        itemName: "",
        inputType: "MASTER",
        quantity: 1,
        unitPrice: 0,
        unitCode: "",
        taxCategoryCode: "",
        memo: "",
        // 新規要望(2026-10-18): 発注書印字納期が日付なら、追加した行の希望納期にもセットする
        requestedDeliveryDate: parseDeliveryDateText(deliveryDate),
        // REQ-020: 受注とつながらない明細は、希望納期を回答納期にも入れる(変更できる)
        answeredDeliveryDate: parseDeliveryDateText(deliveryDate),
      },
    ]);
  }, [deliveryDate, setItems]);

  // 新規要望(2026-10-18): 発注書印字納期に日付を入れたら、希望納期が空欄の明細へ自動でセットする
  // (applyDeliveryDateTextToItems参照。明細ごとに入れた希望納期は上書きしない)
  const handleDeliveryDateChange = useCallback(
    (value: string) => {
      setItems((prev) => applyDeliveryDateTextToItems(prev, deliveryDate, value));
      setDeliveryDate(value);
    },
    [deliveryDate, setDeliveryDate, setItems],
  );

  const moveItemUp = useCallback((index: number) => {
    setItems((prev) => {
      if (index <= 0) return prev;
      const updated = [...prev];
      [updated[index - 1], updated[index]] = [updated[index], updated[index - 1]];
      return updated;
    });
  }, [setItems]);

  const moveItemDown = useCallback((index: number) => {
    setItems((prev) => {
      if (index >= prev.length - 1) return prev;
      const updated = [...prev];
      [updated[index], updated[index + 1]] = [updated[index + 1], updated[index]];
      return updated;
    });
  }, [setItems]);

  const updateItemRow = useCallback((index: number, patch: Partial<PurchaseOrderItemRecord>) => {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  }, [setItems]);

  const onItemTypeChange = useCallback((index: number, type: "MASTER" | "DIRECT") => {
    setItems((prev) =>
      prev.map((it, i) => (i === index ? { ...it, inputType: type, itemId: "", itemName: "" } : it)),
    );
  }, [setItems]);

  const removeItemRow = useCallback((index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  }, [setItems]);

  // 見積のfetchSpecialPrice/購買申請のfetchPurchasePriceと同じ方針(priceType=PURCHASE)
  const fetchPurchasePrice = useCallback(
    async (supplierId: string, itemId: string, quantity: number): Promise<number | null> => {
      if (!supplierId || !itemId) return null;
      try {
        const data = await apiFetch<{ unitPrice?: number }[]>(
          `/api/product-prices?partnerId=${encodeURIComponent(supplierId)}&itemId=${encodeURIComponent(itemId)}&quantity=${quantity}&priceType=PURCHASE`,
        );
        if (data && data.length > 0) return data[0].unitPrice ?? null;
      } catch (err) {
        console.error("仕入単価の取得に失敗しました", err);
      }
      return null;
    },
    [],
  );

  // 品目は候補検索(ProductSearchSelect)で選ぶ。選んだ行の単位・税区分を既定にし、仕入単価を取り直す(解除は null)
  const onItemMasterSelect = useCallback(
    async (index: number, selected: ItemMaster | null) => {
      const itemId = selected?.id ?? "";
      updateItemRow(index, {
        itemId,
        unitCode: selected?.baseUnitCode || "",
        taxCategoryCode: selected?.taxCategoryCode || "",
      });
      if (partnerId && itemId) {
        const currentQuantity = items[index]?.quantity || 1;
        const price = await fetchPurchasePrice(partnerId, itemId, currentQuantity);
        if (price !== null) updateItemRow(index, { unitPrice: price });
      }
    },
    [partnerId, items, updateItemRow, fetchPurchasePrice],
  );

  const onItemQuantityChange = useCallback(
    async (index: number, quantity: number) => {
      updateItemRow(index, { quantity });
      const currentItem = items[index];
      if (currentItem && (currentItem.inputType || "MASTER") === "MASTER" && partnerId && currentItem.itemId) {
        const price = await fetchPurchasePrice(partnerId, currentItem.itemId, quantity);
        if (price !== null) updateItemRow(index, { unitPrice: price });
      }
    },
    [items, partnerId, updateItemRow, fetchPurchasePrice],
  );

  // 見積のhandleCustomerChangeと同じ方針: 仕入先を切り替えた際、既に選択済みのマスタ品目行すべてに
  // ついて、新しい仕入先での登録単価を再取得して反映する
  const onSupplierMasterSelect = useCallback(
    async (newPartnerId: string) => {
      setPartnerId(newPartnerId);
      if (!newPartnerId) return;
      const updates = await Promise.all(
        items.map(async (it, idx) => {
          if ((it.inputType || "MASTER") !== "MASTER" || !it.itemId) return null;
          const price = await fetchPurchasePrice(newPartnerId, it.itemId, it.quantity || 1);
          return price !== null ? { idx, price } : null;
        }),
      );
      setItems((prev) =>
        prev.map((it, i) => {
          const found = updates.find((u) => u && u.idx === i);
          return found ? { ...it, unitPrice: found.price } : it;
        }),
      );
    },
    [items, fetchPurchasePrice, setItems, setPartnerId],
  );

  // 金額計算は _shared/documents/compute-document-amounts.ts(売上の各伝票と共通)
  const calcDiscountTotal = useCallback(() => computeDiscountTotal(items), [items]);
  const calcGrossSubTotal = useCallback(() => computeGrossSubTotal(items), [items]);
  const calcSubTotal = useCallback(() => calcGrossSubTotal() + calcDiscountTotal(), [calcGrossSubTotal, calcDiscountTotal]);

  // BUG-042: 消費税の端数処理(会社設定)
  const taxRoundingMode = useTaxRoundingMode();

  const calcTaxBreakdown = useCallback(
    () => computeTaxBreakdown(items, taxCategories, taxRoundingMode),
    [items, taxCategories, taxRoundingMode],
  );

  const calcTax = useCallback(() => computeTaxTotal(calcTaxBreakdown()), [calcTaxBreakdown]);

  const calcTotal = useCallback(() => calcSubTotal() + calcTax(), [calcSubTotal, calcTax]);

  const totalAmount = calcTotal();
  const taxAmount = calcTax();

  return {
    addItemRow,
    updateItemRow,
    onItemTypeChange,
    onItemMasterSelect,
    onItemQuantityChange,
    removeItemRow,
    moveItemUp,
    moveItemDown,
    totalAmount,
    taxAmount,
    calcSubTotal,
    calcGrossSubTotal,
    calcDiscountTotal,
    calcTax,
    calcTaxBreakdown,
    calcTotal,
    onSupplierMasterSelect,
    handleDeliveryDateChange,
  };
}

export type PurchaseOrderLineItems = ReturnType<typeof usePurchaseOrderItems>;
