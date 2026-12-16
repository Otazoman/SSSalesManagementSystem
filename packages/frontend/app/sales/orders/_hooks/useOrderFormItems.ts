import { useRef, useState } from "react";
import { OrderItem } from "../_types";
import { todayJst } from "shared/date/jst-date";
import type { ProductListRow } from "../../../_shared/types/master-rows";
import { loadProductRow } from "../../_lib/master-lookups";

// BUG-075: ヘッダーの納期の文字が日付なら、明細の納期(YYYY-MM-DD)の形にする。日付でなければ null。
// 年・月・日(2026-11-26・2026/11/26)のほか、年の無い月/日(11/26)も受け付ける。年の無い場合は今年とし、
// 今日(today、YYYY-MM-DD)より前の日付なら来年とみなす(納期は先の日付のため)
export function toItemDeliveryDate(text: string, today: string = todayJst()): string | null {
  const toIso = (y: number, m: number, d: number) => {
    const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const date = new Date(`${iso}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
  };
  const full = /^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s*$/.exec(text);
  if (full) return toIso(Number(full[1]), Number(full[2]), Number(full[3]));
  const monthDay = /^\s*(\d{1,2})\/(\d{1,2})\s*$/.exec(text);
  if (!monthDay) return null;
  const year = Number(today.slice(0, 4));
  const thisYear = toIso(year, Number(monthDay[1]), Number(monthDay[2]));
  if (thisYear && thisYear >= today) return thisYear;
  return toIso(year + 1, Number(monthDay[1]), Number(monthDay[2]));
}

interface UseOrderFormItemsProps {
  partnerId: string;
  fetchSpecialPrice: (partnerId: string, prodID: string, quantity: number) => Promise<number | null>;
  deliveryDate: string;
}

/**
 * 受注の明細行(品目・数量・単価・納期)の状態と行の操作。
 * 品目・数量を変えたときの単価の取得(BUG-054)と、ヘッダーの納期に合わせた明細の納期の追随(BUG-075)を行う。
 */
export function useOrderFormItems({
  partnerId,
  fetchSpecialPrice,
  deliveryDate,
}: UseOrderFormItemsProps) {
  const [items, setItems] = useState<OrderItem[]>([]);
  // 候補検索で選んだ品目の行(標準売価などを使うため)。選んだ時に覚え、それ以外は id で読む(findProductRow)
  const pickedProductsRef = useRef(new Map<string, ProductListRow>());
  const findProductRow = async (id: string): Promise<ProductListRow | null> => {
    const picked = pickedProductsRef.current.get(id);
    if (picked) return picked;
    return loadProductRow(id);
  };
  // BUG-075: ヘッダーの納期(帳票に印字する自由入力)が日付の場合、明細の納期が空欄のものにその日付を入れる。
  // ヘッダーから入れた日付(autoDeliveryDate)のままの明細は、ヘッダーを変えたら一緒に変える(1文字ずつの入力の途中で
  // 「2026/11/2」のように日付が成立しても、続けて入力した「2026/11/26」に追随させるため)。手で入力した明細は変えない。
  // 日付でない文字(「約2週間でお届け」など)・入力の途中の場合は明細を変えない
  const [autoDeliveryDate, setAutoDeliveryDate] = useState<string | null>(null);

  const applyDeliveryDateToItems = (value: string) => {
    const itemDate = toItemDeliveryDate(value);
    if (!itemDate) return;
    const previous = autoDeliveryDate;
    setAutoDeliveryDate(itemDate);
    setItems((prev) =>
      prev.map((item) =>
        !item.deliveryDate || (previous && item.deliveryDate === previous) ? { ...item, deliveryDate: itemDate } : item,
      ),
    );
  };

  // BUG-054: 入力した品目・数量はその場で反映し(単価の取得を待たない)、単価の取得結果は、応答が返った時点で
  // その明細の品目・数量が変わっていない場合だけ反映する。以前は単価の取得を待ってから入力前の明細一覧を元に
  // 上書きしていたため、続けて入力すると、後から返った古い入力への応答で数量が戻ることがあった
  // product: 候補検索で選んだ品目の行(品目を選んだ時だけ渡す。名前・単位・税区分・標準売価に使う)
  const handleItemChange = async (
    index: number,
    field: keyof OrderItem,
    value: OrderItem[keyof OrderItem],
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
    const specialPriceVal = await fetchSpecialPrice(partnerId, targetItemId, targetQuantity);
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
    // BUG-075: ヘッダーの納期が日付なら、追加した行の納期にも入れる
    const headerDate = toItemDeliveryDate(deliveryDate);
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
        ...(headerDate ? { deliveryDate: headerDate } : {}),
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
    findProductRow,
    autoDeliveryDate,
    setAutoDeliveryDate,
    applyDeliveryDateToItems,
    handleItemChange,
    handleItemTypeChange,
    handleAddItemRow,
    handleRemoveItemRow,
    handleMoveItemUp,
    handleMoveItemDown,
  };
}

export type OrderFormItems = ReturnType<typeof useOrderFormItems>;
