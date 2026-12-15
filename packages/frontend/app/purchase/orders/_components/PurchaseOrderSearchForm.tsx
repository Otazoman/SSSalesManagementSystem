import React from "react";
import { UserOption } from "../_types";
import { PartnerSearchSelect, type PartnerSearchStatus } from "../../../_shared/ui/PartnerSearchSelect";

/** 検索条件の仕入先は、取引停止の仕入先でも選べる(過去の発注を探すため) */
const ALL_PARTNER_STATUSES: PartnerSearchStatus[] = ["active", "temporary", "suspended"];

interface PurchaseOrderSearchFormProps {
  userMaster: UserOption[];
  filters: Record<string, string>;
  setFilters: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onClear: () => void;
}

// purchase/requisitions/_components/PurchaseRequisitionSearchForm.tsxと同じ構成
export function PurchaseOrderSearchForm({
  userMaster,
  filters,
  setFilters,
  onClear,
}: PurchaseOrderSearchFormProps) {
  const inputClass =
    "w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900 focus:border-indigo-600 focus:outline-none transition-colors placeholder:text-slate-500 font-medium";

  const handleChange = (field: string, value: string) => {
    setFilters((prev) => ({ ...prev, [field]: value }));
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
      <h2 className="text-xs font-bold text-slate-700 border-b pb-2 border-slate-100">
        🔍 発注データを絞り込み検索
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            発注番号
          </label>
          <input
            type="text"
            className={inputClass}
            placeholder="PO-から始まる番号"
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
            自社担当者
          </label>
          <select
            className={inputClass}
            value={filters.personEmployeeNumber || ""}
            onChange={(e) =>
              handleChange("personEmployeeNumber", e.target.value)
            }
          >
            <option value="">全担当者(すべて)</option>
            {userMaster.map((u) => (
              <option key={u.employeeNumber} value={u.employeeNumber}>
                {u.employeeNumber} ({u.name})
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col space-y-1">
          <label htmlFor="advance-status-filter" className="text-[10px] font-bold text-slate-800">
            前払の取引(REQ-030)
          </label>
          <select
            id="advance-status-filter"
            className={inputClass}
            value={filters.advanceStatus || ""}
            onChange={(e) => handleChange("advanceStatus", e.target.value)}
          >
            <option value="">すべて</option>
            <option value="ADVANCE">前払の取引だけ</option>
            <option value="UNSETTLED">前払で未払のもの</option>
            <option value="SETTLED">前払済のもの</option>
          </select>
        </div>
        <div className="flex flex-col space-y-1 justify-end">
          <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-800 cursor-pointer pb-2">
            <input
              type="checkbox"
              checked={filters.hasUnrecognizedPurchase === "true"}
              onChange={(e) =>
                handleChange(
                  "hasUnrecognizedPurchase",
                  e.target.checked ? "true" : "",
                )
              }
            />
            📦 注残(仕入計上が未済)がある発注のみ
          </label>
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
