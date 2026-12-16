"use client";

// 担当者の一覧に出す取引先(名前・状態)を、一覧に出ている取引先の id だけ by-ids で読む(PERF-13)。
// 取引先の全件は読まない。読み方は共通の by-ids(master-row-batch)と同じ。
import { useMemo } from "react";
import useSWR from "swr";
import { requestMasterRowsByIds } from "../../../_shared/hooks/master-row-batch";
import { PARTNER_BY_IDS_PATH, normalizeNameIds } from "../../../_shared/hooks/use-master-names";
import type { PartnerListRow } from "../../../_shared/types/master-rows";

/** 一覧の取引先の id → 取引先の行(読めなかった id は含まない) */
export function usePartnerRowsByIds(ids: readonly (string | null | undefined)[]): ReadonlyMap<string, PartnerListRow> {
  const sorted = useMemo(() => normalizeNameIds(ids), [ids]);
  const { data } = useSWR<PartnerListRow[]>(
    sorted.length > 0 ? [PARTNER_BY_IDS_PATH, sorted] : null,
    ([base, list]: [string, string[]]) => requestMasterRowsByIds<PartnerListRow>(base, list),
  );
  return useMemo(() => new Map((data ?? []).map((row) => [row.id, row] as const)), [data]);
}
