import type { ProductPriceRecord } from "shared/master/product-prices";
import { CodeNameLookup, IdNameLookup } from "../../../_shared/types/lookup";

// 単価設定の型は packages/shared/src/master/product-prices.ts(Backend の応答の定義から作る)から取る。
// 画面が使う項目だけを取り出す(監査列・有効期間は画面では使わない)。priceType は画面の2値(SALES・PURCHASE)のまま。
export type PriceRecord = Pick<ProductPriceRecord, "id" | "itemId" | "partnerId" | "minQuantity" | "unitPrice" | "unitCode"> & {
  priceType: "SALES" | "PURCHASE";
  status?: ProductPriceRecord["status"];
};

export type UnitLookup = CodeNameLookup;
// 商品マスタの基本単位(baseUnitCode)。単価設定の単位を商品マスタ側と連動させるために必要。
export interface MasterItem extends IdNameLookup {
  baseUnitCode: string;
}
export type MasterPartner = IdNameLookup;
