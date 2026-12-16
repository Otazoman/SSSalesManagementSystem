"use client";

import { useState } from "react";
import { LocationSearchSelect } from "../../../_shared/ui/LocationSearchSelect";
import { LocationRecord, WarehouseRecord } from "../_types";

interface ManualLocationPickerProps {
  /** 倉庫の選択肢(画面の区分で絞った倉庫) */
  warehouses: WarehouseRecord[];
  onSelect: (location: LocationRecord) => void;
}

/**
 * ロケーションコードのPC入力/検索選択(スキャン不可時の代替経路として仕様上必須)。
 * 先に倉庫を選び、その倉庫のロケーションだけを候補検索で選ぶ(全件は読まない。PERF-15)。
 */
export function ManualLocationPicker({ warehouses, onSelect }: ManualLocationPickerProps) {
  // 倉庫を選ぶと、選んでいたロケーションは外す
  const [warehouseId, setWarehouseId] = useState("");
  const [locationId, setLocationId] = useState("");

  return (
    <div className="border border-slate-200 rounded-lg p-3 bg-white space-y-2">
      <span className="text-sm font-bold text-slate-800">⌨️ ロケーションをPC入力で選択</span>
      <select
        value={warehouseId}
        onChange={(e) => {
          setWarehouseId(e.target.value);
          setLocationId("");
        }}
        className="w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900"
      >
        <option value="">倉庫を選んでください</option>
        {warehouses.map((w) => (
          <option key={w.id} value={w.id}>
            {w.id} ({w.name})
          </option>
        ))}
      </select>
      <LocationSearchSelect
        ariaLabel="ロケーション"
        warehouseId={warehouseId}
        value={locationId}
        onChange={(row) => {
          setLocationId(row?.id ?? "");
          if (row) onSelect(row);
        }}
        placeholder="ロケーションコード・名称で検索"
      />
    </div>
  );
}
