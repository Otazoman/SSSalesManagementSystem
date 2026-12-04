import type { ProductRecord, AttachmentFormValue } from "shared/master/products";

// 品目マスタの型は packages/shared/src/master/products.ts(Backend の応答の定義から作る)を使う
export type ItemRecord = ProductRecord;

// 添付ファイル1件の画面用の形。応答の定義の入力と同じ(画面の新規追加は応答の列を持たないため)。
// 画面で使っていた狭い union(IMAGE 等)は、実際の応答では string のため、定義に合わせた
export type ItemAttachment = AttachmentFormValue;

export interface AccountLookup {
  code: string;
  name: string;
}

export interface UnitLookup {
  code: string;
  name: string;
}

export interface SupplierLookup {
  id: string;
  name: string;
}

// ▼ 追加: 消費税マスタの参照型
export interface TaxCategoryLookup {
  code: string;
  name: string;
  taxType: "EXEMPT" | "STANDARD" | "VARIABLE";
  taxRate: number;
}
