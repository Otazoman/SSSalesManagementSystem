import * as v from "valibot";
import { productPriceListResponseSchema, productPriceRecordSchema, type ProductPriceRecord } from "shared/master/product-prices";

// 特値・単価マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/product-prices.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する)。

const AUDIT = {
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** GET /api/product-prices の1件分(監査列・有効期間を含む)。productPriceRecordSchema に合わなければ例外 */
export function priceRecordFixture(
  fields: Pick<ProductPriceRecord, "id" | "itemId" | "priceType" | "unitPrice" | "unitCode" | "status"> &
    Partial<ProductPriceRecord>,
): ProductPriceRecord {
  const record: ProductPriceRecord = {
    partnerId: null,
    minQuantity: 1,
    validFrom: "2026-01-01T00:00:00.000Z",
    validTo: null,
    ...AUDIT,
    ...fields,
  };
  v.parse(productPriceRecordSchema, record);
  return record;
}

/** GET /api/product-prices(page/limit 未指定)の応答(配列)。productPriceListResponseSchema に合わなければ例外 */
export function priceListFixture(
  items: Array<Pick<ProductPriceRecord, "id" | "itemId" | "priceType" | "unitPrice" | "unitCode" | "status"> & Partial<ProductPriceRecord>>,
): ProductPriceRecord[] {
  const body = items.map((item) => priceRecordFixture(item));
  v.parse(productPriceListResponseSchema, body);
  return body;
}
