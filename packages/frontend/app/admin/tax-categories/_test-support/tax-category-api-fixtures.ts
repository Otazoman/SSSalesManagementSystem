import * as v from "valibot";
import {
  taxCategoryListResponseSchema,
  taxCategoryMessageResponseSchema,
  taxCategoryRecordSchema,
  type TaxCategoryRecord,
} from "shared/master/tax-categories";

// 消費税区分マスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/tax-categories.ts の応答の定義で検査する
// (定義と違う形のフィクスチャを作ると、テストの中で失敗する。フロントのテストが古い形のまま通り続けるのを防ぐ)。

/** GET /api/tax-categories の1件分。taxCategoryRecordSchema に合わなければ例外 */
export function taxCategoryRecordFixture(
  fields: Pick<TaxCategoryRecord, "code" | "name" | "taxType" | "taxRate"> & Partial<TaxCategoryRecord>,
): TaxCategoryRecord {
  const record: TaxCategoryRecord = { validFrom: null, validTo: null, ...fields };
  v.parse(taxCategoryRecordSchema, record);
  return record;
}

/** GET /api/tax-categories(page/limit 未指定)の応答(配列)。taxCategoryListResponseSchema に合わなければ例外 */
export function taxCategoryListFixture(
  items: Array<Pick<TaxCategoryRecord, "code" | "name" | "taxType" | "taxRate">>,
): TaxCategoryRecord[] {
  const body = items.map((item) => taxCategoryRecordFixture(item));
  v.parse(taxCategoryListResponseSchema, body);
  return body;
}

/** POST /api/tax-categories/register・PUT /api/tax-categories の応答。taxCategoryMessageResponseSchema に合わなければ例外 */
export function taxCategoryMessageFixture(message: string) {
  const body = { success: true, message };
  v.parse(taxCategoryMessageResponseSchema, body);
  return body;
}
