import type { ItemReorderSettingRecord as ItemReorderSettingResponse } from "shared/master/item-reorder-settings";

// 発注点/安全在庫マスタの型は packages/shared/src/master/item-reorder-settings.ts(Backend の応答の定義から作る)を使う。
// 画面が使わない項目(品目の既定単位・税区分)は外す。status は応答に必ず付くため必須。
// BUG-098: 承認 ON の時は仮登録(temporary)もある。承認 OFF の間・今ある行は active
export type ItemReorderSettingRecord = Omit<ItemReorderSettingResponse, "baseUnitCode" | "taxCategoryCode">;

export interface ItemLookup {
  id: string;
  name: string;
}

export interface WarehouseLookup {
  id: string;
  name: string;
}
