import React from "react";
import {
  UserOption,
  PurchaseRecognitionSearchFilters,
} from "../_types";
import { PartnerSearchSelect, type PartnerSearchStatus } from "../../../_shared/ui/PartnerSearchSelect";

/** 検索条件の取引先は、取引停止の取引先でも選べる(過去の仕入を探すため) */
const ALL_PARTNER_STATUSES: PartnerSearchStatus[] = ["active", "temporary", "suspended"];

interface PurchaseRecognitionSearchFormProps {
  userMaster: UserOption[];
  filters: PurchaseRecognitionSearchFilters;
  setFilters: React.Dispatch<React.SetStateAction<PurchaseRecognitionSearchFilters>>;
  onClear: () => void;
}

export function PurchaseRecognitionSearchForm({
  userMaster,
  filters,
  setFilters,
  onClear,
}: PurchaseRecognitionSearchFormProps) {
  const inputClass =
    "w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900 focus:bg-white focus:border-indigo-600 focus:outline-none transition-colors placeholder:text-slate-500 font-medium";

  const handleChange = (field: keyof PurchaseRecognitionSearchFilters, value: string) => {
    setFilters((prev) => ({ ...prev, [field]: value }));
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
      <h2 className="text-xs font-bold text-slate-700 border-b pb-2 border-slate-100">
        🔍 仕入データを絞り込み検索
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            仕入管理コード
          </label>
          <input
            type="text"
            className={inputClass}
            placeholder="SR-から始まる番号"
            value={filters.id || ""}
            onChange={(e) => handleChange("id", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            仕入件名
          </label>
          <input
            type="text"
            className={inputClass}
            placeholder="件名キーワード"
            value={filters.title || ""}
            onChange={(e) => handleChange("title", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">仕入先</label>
          {/* 空欄は「全仕入先」(絞り込まない)。候補は検索で絞る(PERF-13) */}
          <PartnerSearchSelect
            ariaLabel="仕入先で絞り込み"
            placeholder="全仕入先(コード・名前で検索)"
            types={["SUPPLIER", "BOTH"]}
            statuses={ALL_PARTNER_STATUSES}
            value={filters.partnerId || ""}
            onChange={(row) => setFilters((prev) => ({ ...prev, partnerId: row?.id ?? "" }))}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            伝票種別
          </label>
          <select
            className={inputClass}
            value={filters.documentType || ""}
            onChange={(e) => handleChange("documentType", e.target.value)}
          >
            <option value="">全種別(すべて)</option>
            <option value="PURCHASE">通常仕入</option>
            <option value="RETURN">返品</option>
            <option value="DISCOUNT">値引</option>
            <option value="CORRECTION">赤伝(訂正)</option>
          </select>
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            含まれる品目
          </label>
          <input
            type="text"
            className={inputClass}
            placeholder="品目名の一部で検索"
            value={filters.itemName || ""}
            onChange={(e) => handleChange("itemName", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            作成日 (FROM)
          </label>
          <input
            type="date"
            className={inputClass}
            value={filters.startDate || ""}
            onChange={(e) => handleChange("startDate", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            作成日 (TO)
          </label>
          <input
            type="date"
            className={inputClass}
            value={filters.endDate || ""}
            onChange={(e) => handleChange("endDate", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            自社担当者
          </label>
          <select
            className={inputClass}
            value={filters.purchasePerson || ""}
            onChange={(e) => handleChange("purchasePerson", e.target.value)}
          >
            <option value="">全自社担当者(すべて)</option>
            {userMaster.map((user) => (
              <option key={user.id} value={user.employeeNumber}>
                {user.name} ({user.employeeNumber || "ユーザー"})
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex justify-end pt-1">
        <button
          type="button"
          onClick={onClear}
          className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg transition-colors border border-slate-300 shadow-sm"
        >
          🧹 条件をクリア
        </button>
      </div>
    </div>
  );
}
