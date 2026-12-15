"use client";

// 一覧の行に出す品目名・取引先名を、id から引く(PERF-13)。
// 画面に出ている id だけを読む。読み方は master-row-batch と同じ(キャッシュ済みの id は読まず、
// 残りの id だけを by-ids で、200件ずつ読む)。ページを送っても、前のページの id は読み直さない。
import { useMemo } from "react";
import useSWR from "swr";
import { requestMasterRowsByIds, type MasterRowKey } from "./master-row-batch";
import type { LocationListRow, PartnerListRow, ProductListRow, UserListRow } from "../types/master-rows";

/** id を整える: 空と重複を除き、並びを揃える(同じ組なら同じ key になるように) */
export function normalizeNameIds(ids: readonly (string | null | undefined)[]): string[] {
  const unique = new Set<string>();
  for (const id of ids) if (typeof id === "string" && id !== "") unique.add(id);
  return [...unique].sort();
}

export const PRODUCT_BY_IDS_PATH = "/api/products/by-ids";
export const PARTNER_BY_IDS_PATH = "/api/partners/by-ids";
export const LOCATION_BY_IDS_PATH = "/api/locations/by-ids";
export const USER_BY_IDS_PATH = "/api/users/by-ids";

/** ユーザーの行の key(従業員番号。画面の値・by-ids の id は従業員番号) */
export const userEmployeeNumberKey: MasterRowKey<UserListRow> = (row) => row.employeeNumber;

interface NameLookupOptions<Row> {
  getKey: MasterRowKey<Row>;
  /** 行から表示名を取る(読めない・空の時は id をそのまま返す) */
  getName: (row: Row) => string;
}

/** 品目・取引先・ロケーションは id で読み、行の名前を返す(モジュールの定数にして、再描画で作り直さない) */
const byIdNameOptions = <Row extends { id: string; name: string }>(): NameLookupOptions<Row> => ({
  getKey: (row) => row.id,
  getName: (row) => row.name,
});
const productNameOptions = byIdNameOptions<ProductListRow>();
const partnerNameOptions = byIdNameOptions<PartnerListRow>();
const locationNameOptions = byIdNameOptions<LocationListRow>();
const userNameOptions: NameLookupOptions<UserListRow> = {
  getKey: userEmployeeNumberKey,
  getName: (row) => row.name || row.employeeNumber,
};

function useNameLookup<Row>(
  baseUrl: string,
  ids: readonly (string | null | undefined)[],
  options: NameLookupOptions<Row>,
): (id: string | null | undefined) => string {
  const sorted = useMemo(() => normalizeNameIds(ids), [ids]);
  const { data } = useSWR<Row[]>(
    sorted.length > 0 ? [baseUrl, sorted] : null,
    ([base, list]: [string, string[]]) => requestMasterRowsByIds<Row>(base, list, options.getKey),
  );
  const names = useMemo(
    () => new Map((data ?? []).map((row) => [options.getKey(row), options.getName(row)] as const)),
    [data, options],
  );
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
  return useNameLookup<ProductListRow>(PRODUCT_BY_IDS_PATH, ids, productNameOptions);
}

/**
 * 取引先名の引き当て。ids の取引先のうち、まだ読んでいない id だけを by-ids で読み、id → 取引先名を返す関数を返す。
 * 見つからない・読み込み中の id は、id をそのまま返す(空の id は "")。
 */
export function usePartnerNames(ids: readonly (string | null | undefined)[]): (id: string | null | undefined) => string {
  return useNameLookup<PartnerListRow>(PARTNER_BY_IDS_PATH, ids, partnerNameOptions);
}

/**
 * ロケーション名の引き当て。ids のロケーションのうち、まだ読んでいない id だけを by-ids で読み、id → ロケーション名を返す関数を返す。
 * 見つからない・読み込み中の id は、id をそのまま返す(空の id は "")。
 */
export function useLocationNames(ids: readonly (string | null | undefined)[]): (id: string | null | undefined) => string {
  return useNameLookup<LocationListRow>(LOCATION_BY_IDS_PATH, ids, locationNameOptions);
}

/**
 * ユーザー名の引き当て。ids は従業員番号の一覧。読んでいない従業員番号だけを by-ids で読み、
 * 従業員番号 → 氏名(displayUserName と同じ表示)を返す関数を返す。
 * 見つからない・読み込み中の従業員番号は、従業員番号をそのまま返す(空は "")。
 */
export function useUserNames(ids: readonly (string | null | undefined)[]): (id: string | null | undefined) => string {
  return useNameLookup<UserListRow>(USER_BY_IDS_PATH, ids, userNameOptions);
}
