import React from "react";
import { UserOption } from "../_types";
import { PartnerSearchSelect, type PartnerSearchStatus } from "../../../_shared/ui/PartnerSearchSelect";

/** 検索条件の仕入先は、取引停止の仕入先でも選べる(過去の申請を探すため) */
const ALL_PARTNER_STATUSES: PartnerSearchStatus[] = ["active", "temporary", "suspended"];

interface PurchaseRequisitionSearchFormProps {
  userMaster: UserOption[];
  filters: Record<string, string>;
  setFilters: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onClear: () => void;
}

// purchase/payment/_components/PaymentSearchForm.tsxと同じ構成
export function PurchaseRequisitionSearchForm({
  userMaster,
  filters,
  setFilters,
  onClear,
}: PurchaseRequisitionSearchFormProps) {
  const inputClass =
    "w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900 focus:bg-white focus:border-indigo-600 focus:outline-none transition-colors placeholder:text-slate-500 font-medium";

  const handleChange = (field: string, value: string) => {
    setFilters((prev) => ({ ...prev, [field]: value }));
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
      <h2 className="text-xs font-bold text-slate-700 border-b pb-2 border-slate-100">
        🔍 購買申請を絞り込み検索
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            申請番号
          </label>
          <input
            type="text"
            className={inputClass}
            placeholder="PR-から始まる番号"
            value={filters.id || ""}
            onChange={(e) => handleChange("id", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">件名</label>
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
            onChange={(row) => handleChange("partnerId", row?.id ?? "")}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            含まれる品目
          </label>
          <input
            type="text"
            className={inputClass}
            placeholder="品目コード・品目名"
            value={filters.itemKeyword || ""}
            onChange={(e) => handleChange("itemKeyword", e.target.value)}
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
            自社担当者(申請者)
          </label>
          <select
            className={inputClass}
            value={filters.applicantId || ""}
            onChange={(e) => handleChange("applicantId", e.target.value)}
          >
            <option value="">全担当者(すべて)</option>
            {userMaster.map((u) => (
              <option key={u.employeeNumber} value={u.employeeNumber}>
                {u.employeeNumber} ({u.name})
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
