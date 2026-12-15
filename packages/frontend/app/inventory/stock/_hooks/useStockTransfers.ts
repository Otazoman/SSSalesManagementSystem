import { useCallback, useMemo, useState } from "react";
import { LocationRecord, ProductRecord, WarehouseRecord } from "../_types";
import { StockTransfer } from "../_types/stock-transfers";
import {
  LOCATIONS_URL,
  PRODUCTS_URL,
  WAREHOUSES_URL,
  errorMessage,
  useDocumentRead,
  useMasterRead,
} from "../../_data/inventory-swr";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

const NO_LOCATIONS: LocationRecord[] = [];
const NO_PRODUCTS: ProductRecord[] = [];
const NO_TRANSFERS: StockTransfer[] = [];
const NO_WAREHOUSES: WarehouseRecord[] = [];

// REQ-006: 倉庫間移動の一覧と、倉庫・ロケーション・品目の名前
export function useStockTransfers(enabled: boolean) {
  const [status, setStatus] = useState("open");
  const [warehouseId, setWarehouseId] = useState("");

  // 倉庫・ロケーション・品目の名前(マスタ)。取れなくても一覧は表示する(失敗は MasterLoadErrorNotice で通知する)
  const { data: warehouseData, error: warehouseError, mutate: mutateWarehouse } = useMasterRead<WarehouseRecord[]>(
    enabled ? WAREHOUSES_URL : null,
  );
  const { data: locationData, error: locationError, mutate: mutateLocation } = useMasterRead<LocationRecord[]>(
    enabled ? LOCATIONS_URL : null,
  );
  const { data: productData, error: productError, mutate: mutateProduct } = useMasterRead<ProductRecord[]>(
    enabled ? PRODUCTS_URL : null,
  );
  const masterLoadFailures = useMasterLoadErrors([
    { label: "倉庫マスタ", error: warehouseError, retry: mutateWarehouse },
    { label: "ロケーションマスタ", error: locationError, retry: mutateLocation },
    { label: "品目マスタ", error: productError, retry: mutateProduct },
  ]);
  const warehouses = useMemo(
    () => (warehouseData ?? NO_WAREHOUSES).filter((x) => x.warehouseType !== "DIRECT"),
    [warehouseData],
  );
  const locations = locationData ?? NO_LOCATIONS;
  const products = productData ?? NO_PRODUCTS;

  const params = new URLSearchParams();
  // 「進行中」は出庫の承認待ち・輸送中・一部入庫
  if (status !== "all" && status !== "open") params.set("status", status);
  if (warehouseId) params.set("warehouseId", warehouseId);
  const listKey = enabled ? `/api/stock-transfers${params.size ? `?${params}` : ""}` : null;

  const {
    data: rows,
    error: listError,
    isValidating,
    mutate,
  } = useDocumentRead<StockTransfer[]>(listKey, {
    defaultErrorMessage: "倉庫間移動の一覧の取得に失敗しました",
    keepPreviousData: true,
  });
  const transfers = useMemo(() => {
    if (!rows) return NO_TRANSFERS;
    return status === "open"
      ? rows.filter((t) => ["SHIPPING_PENDING", "IN_TRANSIT", "PARTIALLY_RECEIVED"].includes(t.status))
      : rows;
  }, [rows, status]);
  const error = errorMessage(listError, "倉庫間移動の一覧の取得に失敗しました");

  const reload = useCallback(() => {
    void mutate();
  }, [mutate]);
  return {
    masterLoadFailures,
    status,
    setStatus,
    warehouseId,
    setWarehouseId,
    transfers,
    warehouses,
    locations,
    products,
    loading: isValidating,
    error,
    reload,
    warehouseName: (id: string | null) => warehouses.find((w) => w.id === id)?.name ?? id ?? "",
    productName: (id: string) => products.find((p) => p.id === id)?.name ?? id,
    locationName: (id: string | null) => (id ? (locations.find((l) => l.id === id)?.name ?? id) : ""),
  };
}
