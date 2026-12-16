import { useCallback } from "react";
import type { ItemMaster, PurchaseRequisitionItemRecord } from "../_types";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { DocumentAmountLine } from "../../../_shared/documents/compute-document-amounts";
import {
  computeDiscountTotal,
  computeGrossSubTotal,
  computeTaxBreakdown,
  computeTaxTotal,
} from "../../../_shared/documents/compute-document-amounts";
import { useTaxRoundingMode } from "../../../_shared/app/use-tax-rounding-mode";
import type { usePurchaseRequisitionMasters } from "./usePurchaseRequisitionMasters";
import type { usePurchaseRequisitionForm } from "./usePurchaseRequisitionForm";

// Item9 Phase3: master/product-structures(_hooks/useBomOperations.ts)のスタイルに倣い、
// 検索/CRUD/承認申請/CSVを1つのフックに集約する(見積の4分割は本機能の規模には過剰なため踏襲しない)
// 金額計算(_shared/documents)に渡す形へ変換する。明細の単価は estimatedUnitPrice
function toAmountLines<T extends { quantity: number; estimatedUnitPrice: number; taxCategoryCode?: string | null }>(
  items: readonly T[],
): DocumentAmountLine[] {
  return items.map((it) => ({
    quantity: it.quantity,
    unitPrice: it.estimatedUnitPrice,
    taxCategoryCode: it.taxCategoryCode,
  }));
}

// 明細・単価・金額(小計/値引/税/合計)。仕入先を変えた時の単価再取得もここに含む
export function usePurchaseRequisitionItems({
  masters,
  form,
}: {
  masters: ReturnType<typeof usePurchaseRequisitionMasters>;
  form: ReturnType<typeof usePurchaseRequisitionForm>;
}) {
  const { taxCategories } = masters;
  const {
    partnerId,
    partnerInputType,
    setPartnerId,
    setPartnerName,
    setPartnerInputType,
  } = form;
  const { items, setItems } = form;

  const addItemRow = useCallback(() => {
    setItems((prev) => [
      ...prev,
      {
        itemId: "",
        itemName: "",
        inputType: "MASTER",
        quantity: 1,
        estimatedUnitPrice: 0,
        unitCode: "",
        taxCategoryCode: "",
        memo: "",
      },
    ]);
  }, [setItems]);

  // quote_itemsのhandleMoveItemUp/handleMoveItemDownと同じ方針(配列の並び順=sortOrder、
  // サーバー側はinsert時の配列インデックスをsortOrderとして保存する)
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

  const updateItemRow = useCallback(
    (index: number, patch: Partial<PurchaseRequisitionItemRecord>) => {
      setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));
    },
    [setItems],
  );

  // quote_itemsのhandleItemTypeChangeと同じ方針: 形式(マスタ選択/手入力)切替時は
  // itemId/itemNameをクリアする(切替前の値を引きずらないため)
  const onItemTypeChange = useCallback((index: number, type: "MASTER" | "DIRECT") => {
    setItems((prev) =>
      prev.map((it, i) => (i === index ? { ...it, inputType: type, itemId: "", itemName: "" } : it)),
    );
  }, [setItems]);

  const removeItemRow = useCallback((index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  }, [setItems]);

  // 見積のfetchSpecialPriceと同じ方針(/api/product-prices)。priceType="PURCHASE"+仕入先(partnerId)+
  // 品目+数量で、商品単価マスタに登録済みの仕入単価(数量帯に応じた特値)を検索する。
  // 一致する行が無ければnullを返し、その場合estimatedUnitPriceは変更しない(手入力のまま)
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

  // 品目をマスタ選択した際(候補検索で選んだ行。解除は null)、単位/税区分に加えて仕入先向けの登録済み単価があれば自動反映する
  const onItemMasterSelect = useCallback(
    async (index: number, selected: ItemMaster | null) => {
      const itemId = selected?.id ?? "";
      updateItemRow(index, {
        itemId,
        unitCode: selected?.baseUnitCode || "",
        taxCategoryCode: selected?.taxCategoryCode || "",
      });
      if (partnerInputType === "MASTER" && partnerId && itemId) {
        const currentQuantity = items[index]?.quantity || 1;
        const price = await fetchPurchasePrice(partnerId, itemId, currentQuantity);
        if (price !== null) updateItemRow(index, { estimatedUnitPrice: price });
      }
    },
    [partnerId, partnerInputType, items, updateItemRow, fetchPurchasePrice],
  );

  // 数量変更時も数量帯によって単価が変わりうるため、マスタ選択済みの行は仕入単価を再取得する
  const onItemQuantityChange = useCallback(
    async (index: number, quantity: number) => {
      updateItemRow(index, { quantity });
      const currentItem = items[index];
      if (
        currentItem &&
        (currentItem.inputType || "MASTER") === "MASTER" &&
        partnerInputType === "MASTER" &&
        partnerId &&
        currentItem.itemId
      ) {
        const price = await fetchPurchasePrice(partnerId, currentItem.itemId, quantity);
        if (price !== null) updateItemRow(index, { estimatedUnitPrice: price });
      }
    },
    [items, partnerId, partnerInputType, updateItemRow, fetchPurchasePrice],
  );

  // 見積のhandleCustomerChangeと同じ方針: 仕入先(マスタ選択)を切り替えた際、既に選択済みの
  // マスタ品目行すべてについて、新しい仕入先での登録単価を再取得して反映する
  // 名前は候補検索で選んだ行から受け取る(解除は "")
  const onSupplierMasterSelect = useCallback(
    async (newPartnerId: string, newPartnerName: string = "") => {
      setPartnerId(newPartnerId);
      // REQ-019: 仕入先はマスタからの選択だけ。保存する仕入先名はマスタの名称にする(以前の自由入力の申請も、選び直すとマスタになる)
      setPartnerInputType("MASTER");
      setPartnerName(newPartnerName);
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
          return found ? { ...it, estimatedUnitPrice: found.price } : it;
        }),
      );
    },
    [items, fetchPurchasePrice, setPartnerId, setPartnerInputType, setPartnerName, setItems],
  );

  // 金額計算は _shared/documents/compute-document-amounts.ts(売上の各伝票と共通)。見積の単価 estimatedUnitPrice を unitPrice として渡す
  const calcDiscountTotal = useCallback(() => computeDiscountTotal(toAmountLines(items)), [items]);
  const calcGrossSubTotal = useCallback(() => computeGrossSubTotal(toAmountLines(items)), [items]);
  const calcSubTotal = useCallback(
    () => calcGrossSubTotal() + calcDiscountTotal(),
    [calcGrossSubTotal, calcDiscountTotal],
  );

  // BUG-042: 消費税の端数処理(会社設定)
  const taxRoundingMode = useTaxRoundingMode();

  const calcTaxBreakdown = useCallback(
    () => computeTaxBreakdown(toAmountLines(items), taxCategories, taxRoundingMode),
    [items, taxCategories, taxRoundingMode],
  );

  const calcTax = useCallback(() => computeTaxTotal(calcTaxBreakdown()), [calcTaxBreakdown]);

  const calcTotal = useCallback(() => calcSubTotal() + calcTax(), [calcSubTotal, calcTax]);

  const totalAmount = calcTotal();
  const taxAmount = calcTax();

  return {
    items,
    setItems,
    addItemRow,
    updateItemRow,
    onItemTypeChange,
    onItemMasterSelect,
    onItemQuantityChange,
    removeItemRow,
    moveItemUp,
    moveItemDown,
    onSupplierMasterSelect,
    calcSubTotal,
    calcGrossSubTotal,
    calcDiscountTotal,
    calcTax,
    calcTaxBreakdown,
    calcTotal,
    totalAmount,
    taxAmount,
  };
}
