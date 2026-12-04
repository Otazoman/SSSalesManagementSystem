import * as v from "valibot";
import { productListResponseSchema, productRecordSchema, type ProductRecord } from "shared/master/products";

// 品目マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/products.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

/** GET /api/products の1件分(単価・添付ファイルを含む)。productRecordSchema に合わなければ例外 */
export function productRecordFixture(
  fields: Pick<ProductRecord, "id" | "name" | "status"> & Partial<ProductRecord>,
): ProductRecord {
  const record: ProductRecord = {
    isPurchased: false,
    isSales: false,
    isService: false,
    baseUnitCode: "PCS",
    taxCategoryCode: "TAX_10",
    productBarcode: null,
    accountCode: null,
    supplierId: null,
    supplierPartNumber: null,
    memo: null,
    standardSalesPrice: 0,
    standardPurchasePrice: 0,
    attachments: [],
    ...fields,
  };
  v.parse(productRecordSchema, record);
  return record;
}

/** GET /api/products(page/limit 未指定)の応答(配列)。productListResponseSchema に合わなければ例外 */
export function productListFixture(items: Array<Pick<ProductRecord, "id" | "name" | "status"> & Partial<ProductRecord>>): ProductRecord[] {
  const body = items.map((item) => productRecordFixture(item));
  v.parse(productListResponseSchema, body);
  return body;
}
