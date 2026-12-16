import { useState } from "react";
import { SalesInvoiceItem, SalesOrderItemProgress } from "../_types";
import { SalesInvoiceFormHeader } from "./useSalesInvoiceFormHeader";
import { SalesInvoiceFormItems } from "./useSalesInvoiceItems";
import { settleMasterInputTypes } from "../../_lib/master-lookups";

interface UseSalesInvoiceOrderPickerProps {
  header: SalesInvoiceFormHeader;
  items: SalesInvoiceFormItems;
}

/**
 * 「受注から選択」ピッカー(Item8)。受注の明細を売上の明細へ取り込む。
 * 受注検索・明細取得自体はモーダル側が行う。
 */
export function useSalesInvoiceOrderPicker({ header, items }: UseSalesInvoiceOrderPickerProps) {
  const { partnerId, setPartnerId, setSalesOrderId, setProjectId, invoiceTitle, setInvoiceTitle } = header;
  const { items: currentItems, setItems } = items;

  // Item8: 「受注から選択」ピッカーの状態
  const [showOrderPicker, setShowOrderPicker] = useState(false);

  // Item8: 「受注から選択」ピッカーを開く(受注検索・明細取得自体はモーダル側が行う)
  const openOrderPicker = () => {
    setShowOrderPicker(true);
  };

  // ピッカーで選択された受注・明細(数量入力込み)を、現在の明細一覧へ追加する。
  // BUG-050: 取引先を受注の得意先に切り替える。別の得意先の受注明細が既に入っている場合は
  // 追加せず、ピッカーに表示する理由を返す(1つの売上に複数の得意先の受注は混在できない)
  const applyOrderSelection = (
    targetOrderId: string,
    selections: Array<{ progress: SalesOrderItemProgress; quantity: number }>,
    orderProjectId?: string | null,
    orderPartnerId?: string | null,
    orderTitle?: string | null,
  ): string | undefined => {
    if (orderPartnerId && orderPartnerId !== partnerId && currentItems.some((item) => !!item.sourceOrderItemId)) {
      return "別の得意先の受注明細が既に入っているため、この受注は追加できません(1つの売上には同じ得意先の受注だけをまとめられます)";
    }
    const newItems: SalesInvoiceItem[] = selections
      .filter((s) => s.quantity > 0)
      .map((s) => ({
        itemId: s.progress.itemId || "",
        itemName: s.progress.itemName || "",
        // 品目マスタにあるかは by-ids で確かめる(下の settleMasterInputTypes)。ひとまず品目IDがあれば「マスタ選択」
        inputType: s.progress.itemId ? "MASTER" : "DIRECT",
        quantity: s.quantity,
        unitPrice: s.progress.unitPrice,
        unitCode: s.progress.unitCode || "",
        taxCategoryCode: s.progress.taxCategoryCode || "",
        accountCode: s.progress.accountCode || null,
        sourceOrderItemId: s.progress.salesOrderItemId,
      }));

    setSalesOrderId(targetOrderId);
    if (orderPartnerId) setPartnerId(orderPartnerId);
    if (orderProjectId) setProjectId(orderProjectId);
    // BUG-117: 件名が空なら、受注の件名を引き継ぐ(入力済みの件名は変えない)
    if (orderTitle && !invoiceTitle.trim()) setInvoiceTitle(orderTitle);
    setItems((prev) => {
      const withoutEmptyFirstRow = prev.length === 1 && !prev[0].itemId ? [] : prev;
      return [...withoutEmptyFirstRow, ...newItems];
    });
    settleMasterInputTypes(setItems, newItems.map((item) => item.itemId));
    setShowOrderPicker(false);
  };

  return {
    showOrderPicker,
    setShowOrderPicker,
    openOrderPicker,
    applyOrderSelection,
  };
}

export type SalesInvoiceOrderPicker = ReturnType<typeof useSalesInvoiceOrderPicker>;
