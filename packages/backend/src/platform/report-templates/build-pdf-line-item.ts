import { DEFAULT_ITEM_NAME } from "../documents/document-defaults";

// 帳票 PDF の明細1行(見積・受注・売上・請求・発注・仕入計上で共通の項目)。
// 品目名が空の時は、マスタの品目名の既定値(DEFAULT_ITEM_NAME)を印字する。
// 帳票ごとに追加する項目(納期など)は、呼び出し側で足す。
export type PdfLineItemSource = {
  itemName: string | null;
  quantity: number;
  unitPrice: number;
};

export function buildPdfLineItem(item: PdfLineItemSource) {
  return {
    itemName: item.itemName || DEFAULT_ITEM_NAME,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
  };
}
