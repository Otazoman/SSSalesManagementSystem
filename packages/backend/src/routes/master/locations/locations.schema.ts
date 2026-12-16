import * as v from "valibot";

// ロケーションマスタの入力チェック・応答の定義は packages/shared/src/master/locations.ts に1か所だけ置く
// (API の説明書(/api/openapi.json)・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・service)を変えないための再公開。
export {
  registerLocationSchema,
  updateLocationSchema,
  getLocationsQuerySchema,
  locationListQuerySchema,
  locationRecordSchema,
  locationListResponseSchema,
  registerLocationResponseSchema,
  locationIdsQuerySchema,
  locationByIdsResponseSchema,
} from "shared/master/locations";
export type {
  RegisterLocationInput,
  UpdateLocationInput,
  GetLocationsQuery,
  LocationRecordRow,
  LocationPageRow,
} from "shared/master/locations";

// パラメータ (:id)。ロケーションのルート固有の定義のためここに残す
export const IdParamSchema = v.object({
  id: v.string(),
});
