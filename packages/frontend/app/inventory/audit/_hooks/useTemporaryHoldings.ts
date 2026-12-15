import { useCallback, useState } from "react";
import { TemporaryHolding } from "../_types/temporary-holdings";
import { usePartnerNames } from "../../../_shared/hooks/use-master-names";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import {
  WAREHOUSES_URL,
  errorMessage,
  useDocumentRead,
  useMasterRead,
} from "../../_data/inventory-swr";

// REQ-011(2): 一時保管の一覧と、倉庫・取引先の名前(選択肢・表示用)
export interface HoldingFilters {
  category: string;
  status: string;
  warehouseId: string;
  keyword: string;
}

export const EMPTY_HOLDING_FILTERS: HoldingFilters = { category: "all", status: "HOLDING", warehouseId: "", keyword: "" };

export interface NamedOption {
  id: string;
  name: string;
}

export function holdingsQuery(filters: HoldingFilters): string {
  const params = new URLSearchParams();
  if (filters.category !== "all") params.set("category", filters.category);
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.warehouseId) params.set("warehouseId", filters.warehouseId);
  if (filters.keyword.trim()) params.set("keyword", filters.keyword.trim());
  return params.toString();
}

const NO_HOLDINGS: TemporaryHolding[] = [];
const NO_NAMED: NamedOption[] = [];

export function useTemporaryHoldings(enabled: boolean) {
  const [filters, setFilters] = useState<HoldingFilters>(EMPTY_HOLDING_FILTERS);

  // 倉庫の名前(マスタ)。取れなくても一覧は表示する(エラーは表示しない)
  const { data: warehouseData, error: warehouseError, mutate: mutateWarehouse } = useMasterRead<NamedOption[]>(enabled ? WAREHOUSES_URL : null);
  const masterLoadFailures = useMasterLoadErrors([
    { label: "倉庫マスタ", error: warehouseError, retry: mutateWarehouse },
  ]);
  const warehouses = warehouseData ?? NO_NAMED;

  const query = holdingsQuery(filters);
  const listKey = enabled ? `/api/temporary-holdings${query ? `?${query}` : ""}` : null;
  const {
    data: rows,
    error: listError,
    isValidating,
    mutate,
  } = useDocumentRead<TemporaryHolding[]>(listKey, {
    defaultErrorMessage: "一時保管の一覧の取得に失敗しました",
    keepPreviousData: true,
  });
  const holdings = rows ?? NO_HOLDINGS;
  const error = errorMessage(listError, "一時保管の一覧の取得に失敗しました");

  const reload = useCallback(() => {
    void mutate();
  }, [mutate]);
  const nameOf = (list: NamedOption[], id: string | null) => (id ? (list.find((o) => o.id === id)?.name ?? id) : "");
  // 取引先の名前は、一覧に出している一時保管の取引先の id だけ読む(PERF-13)
  const partnerNameOf = usePartnerNames(holdings.map((h) => h.partnerId));

  return {
    masterLoadFailures,
    filters,
    setFilters,
    holdings,
    warehouses,
    loading: isValidating,
    error,
    reload,
    query,
    warehouseName: (id: string | null) => nameOf(warehouses, id),
    partnerName: (id: string | null) => partnerNameOf(id),
  };
}
