"use client";

import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";

// 絞り込みの選択肢(得意先・仕入先・品目・倉庫)。取得に失敗しても画面は使えるように、空の一覧にする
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
  const customers = useSWR<MasterOption[]>(
    enabled ? "/api/partners?type=CUSTOMER&type=BOTH" : null,
    () => fetchPartnersOfTypes<MasterOption>(["CUSTOMER", "BOTH"]),
    MASTER_SWR_OPTIONS,
  );
  const suppliers = useSWR<MasterOption[]>(
    enabled ? "/api/partners?type=SUPPLIER&type=BOTH" : null,
    () => fetchPartnersOfTypes<MasterOption>(["SUPPLIER", "BOTH"]),
    MASTER_SWR_OPTIONS,
  );
  const items = useSWR<MasterOption[]>(
    enabled ? "/api/products" : null,
    (url: string) => apiFetch<MasterOption[]>(url),
    MASTER_SWR_OPTIONS,
  );
  const warehouses = useSWR<MasterOption[]>(
    enabled ? "/api/warehouses" : null,
    (url: string) => apiFetch<MasterOption[]>(url),
    MASTER_SWR_OPTIONS,
  );

  return {
    partners: optionsOf(customers.data, customers.error),
    suppliers: optionsOf(suppliers.data, suppliers.error),
    items: optionsOf(items.data, items.error),
    warehouses: optionsOf(warehouses.data, warehouses.error),
  };
}
