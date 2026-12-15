"use client";

import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

// 絞り込みの選択肢(倉庫)。取得に失敗しても画面は使えるように、空の一覧にする。取引先と品目は候補検索で選ぶ(PERF-13)
export interface MasterOption {
  id: string;
  name: string;
}

const NO_OPTIONS: MasterOption[] = [];

// マスタの読み込み(SWR・MASTER の preset)。失敗した時は空の一覧にする(従来の .catch(() => []) と同じ)
function optionsOf(data: MasterOption[] | undefined, error: unknown): MasterOption[] {
  return error ? NO_OPTIONS : (data ?? NO_OPTIONS);
}

export function useAnalyticsMasters(enabled: boolean) {
  const warehouses = useSWR<MasterOption[]>(
    enabled ? "/api/warehouses" : null,
    (url: string) => apiFetch<MasterOption[]>(url),
    masterSwrOptions("倉庫マスタ"),
  );
  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "倉庫マスタ", error: warehouses.error, retry: warehouses.mutate },
  ]);

  return {
    warehouses: optionsOf(warehouses.data, warehouses.error),
    masterLoadFailures,
  };
}
