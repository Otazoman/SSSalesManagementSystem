import type { IdNameLookup } from "../../../_shared/types/lookup";

// ロケーションマスタの型は packages/shared/src/master/locations.ts(Backend の応答の定義から作る)を使う
export type { LocationRecord } from "shared/master/locations";

export type WarehouseSimple = IdNameLookup;
