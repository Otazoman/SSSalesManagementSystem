"use client";

// 在庫・棚卸の画面で、品目を id から1件引く(PERF-13)。品目マスタの全件は読まない。
// 読みは master-row-batch(同じ tick の id はまとめ、読んだ行はキャッシュする)。
import { requestMasterRowById } from "../../_shared/hooks/master-row-batch";
import { LOCATION_BY_IDS_PATH, PRODUCT_BY_IDS_PATH } from "../../_shared/hooks/use-master-names";
import type { LocationListRow, ProductListRow } from "../../_shared/types/master-rows";

/** 品目を id で1件読む(見つからない時は null)。状態は問わない */
export function fetchProductById(id: string): Promise<ProductListRow | null> {
  return requestMasterRowById<ProductListRow>(PRODUCT_BY_IDS_PATH, id);
}

/** 有効(active)な品目だけを id で1件読む(従来の「有効な品目の一覧」と同じ範囲) */
export async function fetchActiveProductById(id: string): Promise<ProductListRow | null> {
  const row = await fetchProductById(id);
  return row && row.status === "active" ? row : null;
}

/** ロケーションを id で1件読む(見つからない時は null)。状態は問わない(PERF-15) */
export function fetchLocationById(id: string): Promise<LocationListRow | null> {
  return requestMasterRowById<LocationListRow>(LOCATION_BY_IDS_PATH, id);
}

/** 有効(active)なロケーションだけを id で1件読む(従来の「有効なロケーションの一覧」と同じ範囲)(PERF-15) */
export async function fetchActiveLocationById(id: string): Promise<LocationListRow | null> {
  const row = await fetchLocationById(id);
  return row && row.status === "active" ? row : null;
}
