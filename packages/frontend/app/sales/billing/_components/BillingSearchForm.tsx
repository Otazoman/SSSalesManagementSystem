import React from "react";
import { BillingSearchFilters } from "../_types";
import { PartnerSearchSelect } from "../../../_shared/ui/PartnerSearchSelect";
import type { PartnerListRow } from "../../../_shared/types/master-rows";

// 検索条件の請求先は、取引停止の取引先も含めて選べる(以前の一覧と同じ)
const FILTER_PARTNER_STATUSES = ["active", "temporary", "suspended"] as const;

interface BillingSearchFormProps {
  filters: BillingSearchFilters;
  setFilters: React.Dispatch<React.SetStateAction<BillingSearchFilters>>;
  onClear: () => void;
}

// Item8 Phase4: sales/invoices/_components/SalesInvoiceSearchForm.tsxと同じ構成
export function BillingSearchForm({
  filters,
  setFilters,
  onClear,
}: BillingSearchFormProps) {
  const inputClass =
    "w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900 focus:bg-white focus:border-indigo-600 focus:outline-none transition-colors placeholder:text-slate-500 font-medium";

  const handleChange = (field: keyof BillingSearchFilters, value: string) => {
    setFilters((prev) => ({ ...prev, [field]: value }));
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
      <h2 className="text-xs font-bold text-slate-700 border-b pb-2 border-slate-100">
        🔍 請求データを絞り込み検索
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            請求管理コード
          </label>
          <input
            type="text"
            className={inputClass}
            placeholder="BL-から始まる番号"
            value={filters.id || ""}
            onChange={(e) => handleChange("id", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            請求件名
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
          <label htmlFor="billing-search-partner" className="text-[10px] font-bold text-slate-800">請求先</label>
          <PartnerSearchSelect
            id="billing-search-partner"
            placeholder="コード・名前で検索(空欄は全取引先)"
            types={["CUSTOMER", "BOTH"]}
            statuses={[...FILTER_PARTNER_STATUSES]}
            value={filters.partnerId || ""}
            onChange={(row: PartnerListRow | null) => handleChange("partnerId", row?.id ?? "")}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            請求日 (FROM)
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
            請求日 (TO)
          </label>
          <input
            type="date"
            className={inputClass}
            value={filters.endDate || ""}
            onChange={(e) => handleChange("endDate", e.target.value)}
          />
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
