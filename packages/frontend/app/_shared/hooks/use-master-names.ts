"use client";

// 一覧の行に出す品目名・取引先名を、id から引く(PERF-13)。
// 画面に出ている id だけを読む。読み方は master-row-batch と同じ(キャッシュ済みの id は読まず、
// 残りの id だけを by-ids で、200件ずつ読む)。ページを送っても、前のページの id は読み直さない。
import { useMemo } from "react";
import useSWR from "swr";
import { requestMasterRowsByIds } from "./master-row-batch";
import type { PartnerListRow, ProductListRow } from "../types/master-rows";

/** id を整える: 空と重複を除き、並びを揃える(同じ組なら同じ key になるように) */
export function normalizeNameIds(ids: readonly (string | null | undefined)[]): string[] {
  const unique = new Set<string>();
  for (const id of ids) if (typeof id === "string" && id !== "") unique.add(id);
  return [...unique].sort();
}

export const PRODUCT_BY_IDS_PATH = "/api/products/by-ids";
export const PARTNER_BY_IDS_PATH = "/api/partners/by-ids";

function useNameLookup<Row extends { id: string; name: string }>(
  baseUrl: string,
  ids: readonly (string | null | undefined)[],
): (id: string | null | undefined) => string {
  const sorted = useMemo(() => normalizeNameIds(ids), [ids]);
  const { data } = useSWR<Row[]>(
    sorted.length > 0 ? [baseUrl, sorted] : null,
    ([base, list]: [string, string[]]) => requestMasterRowsByIds<Row>(base, list),
  );
  const names = useMemo(() => new Map((data ?? []).map((row) => [row.id, row.name] as const)), [data]);
  return useMemo(
    () => (id) => {
      if (!id) return "";
      return names.get(id) ?? id;
    },
    [names],
  );
}

/**
 * 品目名の引き当て。ids の品目のうち、まだ読んでいない id だけを by-ids で読み、id → 品目名を返す関数を返す。
 * 見つからない・読み込み中の id は、id をそのまま返す(空の id は "")。
 */
export function useProductNames(ids: readonly (string | null | undefined)[]): (id: string | null | undefined) => string {
  return useNameLookup<ProductListRow>(PRODUCT_BY_IDS_PATH, ids);
}

/**
 * 取引先名の引き当て。ids の取引先のうち、まだ読んでいない id だけを by-ids で読み、id → 取引先名を返す関数を返す。
 * 見つからない・読み込み中の id は、id をそのまま返す(空の id は "")。
 */
export function usePartnerNames(ids: readonly (string | null | undefined)[]): (id: string | null | undefined) => string {
  return useNameLookup<PartnerListRow>(PARTNER_BY_IDS_PATH, ids);
}
