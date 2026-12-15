// 候補検索・一括取得(PERF-13)で使う、マスタの1行の形。
// backend の一覧・by-ids・by-scan-code の応答と同じ形(shared のレコードの型をそのまま使う)。
import type { ProductRecord } from "shared/master/products";
import type { PartnerRecord } from "shared/master/partners";
import type { LocationRecord } from "shared/master/locations";
import type { UserRecord } from "shared/admin/users";

/** 品目マスタの1行(GET /api/products・GET /api/products/by-ids・GET /api/products/by-scan-code の product) */
export type ProductListRow = ProductRecord;

/** 取引先マスタの1行(GET /api/partners・GET /api/partners/by-ids)。type は "CUSTOMER" | "SUPPLIER" | "BOTH" | "PROSPECT" | "WAREHOUSE" */
export type PartnerListRow = PartnerRecord;

/** ロケーションマスタの1行(GET /api/locations・GET /api/locations/by-ids) */
export type LocationListRow = LocationRecord;

/** ユーザーの1行(GET /api/users・GET /api/users/by-ids。所属・権限(relations)込み。id は内部の ID、値の受け渡しは employeeNumber) */
export type UserListRow = UserRecord;
