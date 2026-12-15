"use client";

import { LocationRecord, WarehouseRecord } from "../_types";
import { ProductSearchSelect } from "../../../_shared/ui/ProductSearchSelect";

const selectClass =
  "w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900";

interface StockSearchPanelProps {
  warehouses: WarehouseRecord[];
  locations: LocationRecord[];
  warehouseId: string;
  setWarehouseId: (v: string) => void;
  locationId: string;
  setLocationId: (v: string) => void;
  itemId: string;
  setItemId: (v: string) => void;
  onClear: () => void;
}

export function StockSearchPanel({
  warehouses,
  locations,
  warehouseId,
  setWarehouseId,
  locationId,
  setLocationId,
  itemId,
  setItemId,
  onClear,
}: StockSearchPanelProps) {
  return (
    <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="text-sm text-slate-800 block mb-1">倉庫</label>
          <select
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            className={selectClass}
          >
            <option value="">すべて</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.id} ({w.name})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-sm text-slate-800 block mb-1">ロケーション</label>
          <select
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className={selectClass}
          >
            <option value="">すべて</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.id} ({l.name})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="stock-search-item" className="text-sm text-slate-800 block mb-1">品目</label>
          {/* 品目は候補検索で選ぶ(PERF-13)。空なら絞り込まない */}
          <ProductSearchSelect
            id="stock-search-item"
            value={itemId}
            onChange={(row) => setItemId(row?.id ?? "")}
            placeholder="すべて(コード・名前で検索)"
          />
        </div>
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onClear}
          className="text-sm text-slate-800 hover:text-slate-900 font-bold cursor-pointer"
        >
          条件をクリア
        </button>
      </div>
    </div>
  );
}
