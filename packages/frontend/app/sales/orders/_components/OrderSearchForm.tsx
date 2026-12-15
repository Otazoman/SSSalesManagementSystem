import React, { useState } from "react";
import { UserOption, OrderSearchFilters } from "../_types";
import { PartnerSearchSelect } from "../../../_shared/ui/PartnerSearchSelect";
import type { PartnerListRow } from "../../../_shared/types/master-rows";

// 検索条件の取引先は、取引停止の取引先も含めて選べる(以前の一覧と同じ)
const FILTER_PARTNER_STATUSES = ["active", "temporary", "suspended"] as const;

interface OrderSearchFormProps {
  userMaster: UserOption[];
  filters: OrderSearchFilters;
  setFilters: React.Dispatch<React.SetStateAction<OrderSearchFilters>>;
  onClear: () => void;
}

export function OrderSearchForm({
  userMaster,
  filters,
  setFilters,
  onClear,
}: OrderSearchFormProps) {
  const inputClass =
    "w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900 focus:border-indigo-600 focus:outline-none transition-colors placeholder:text-slate-500 font-medium";

  const handleChange = (field: keyof OrderSearchFilters, value: string) => {
    setFilters((prev) => ({ ...prev, [field]: value }));
  };

  // 品目の検索条件: 候補から選んだ品目の行(表示と選択中の値に使う)。検索の条件は品目名(含む)で送る
  // (受注の一覧の API は品目名での絞り込みのため)。条件をクリアして名前が変わったら選択も外れる

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
      <h2 className="text-xs font-bold text-slate-700 border-b pb-2 border-slate-100">
        🔍 受注データを絞り込み検索
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            受注管理コード
          </label>
          <input
            type="text"
            className={inputClass}
            placeholder="SO-から始まる番号"
            value={filters.id || ""}
            onChange={(e) => handleChange("id", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            受注件名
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
          <label htmlFor="order-search-partner" className="text-[10px] font-bold text-slate-800">取引先</label>
          <PartnerSearchSelect
            id="order-search-partner"
            placeholder="コード・名前で検索(空欄は全取引先)"
            types={["CUSTOMER", "BOTH"]}
            statuses={[...FILTER_PARTNER_STATUSES]}
            value={filters.partnerId || ""}
            onChange={(row: PartnerListRow | null) => handleChange("partnerId", row?.id ?? "")}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label htmlFor="order-search-item" className="text-[10px] font-bold text-slate-800">
            含まれる品目
          </label>
          {/* 品目名は部分一致で絞り込む(API の itemName)。候補一覧は出さず、入力した文字で絞る */}
          <input
            id="order-search-item"
            type="text"
            className={inputClass}
            placeholder="品目名の一部を入力(空欄は全品目)"
            value={filters.itemName || ""}
            onChange={(e) => handleChange("itemName", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            受注日 (FROM)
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
            受注日 (TO)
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
            value={filters.salesPerson || ""}
            onChange={(e) => handleChange("salesPerson", e.target.value)}
          >
            <option value="">全自社担当者(すべて)</option>
            {userMaster.map((user) => (
              <option key={user.id} value={user.employeeNumber}>
                {user.name} ({user.employeeNumber || "ユーザー"})
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col space-y-1">
          <label htmlFor="advance-status-filter" className="text-[10px] font-bold text-slate-800">
            前受の取引(REQ-030)
          </label>
          <select
            id="advance-status-filter"
            className={inputClass}
            value={filters.advanceStatus || ""}
            onChange={(e) => handleChange("advanceStatus", e.target.value)}
          >
            <option value="">すべて</option>
            <option value="ADVANCE">前受の取引だけ</option>
            <option value="UNSETTLED">前受で未入金のもの</option>
            <option value="SETTLED">前受済のもの</option>
          </select>
        </div>
        <div className="flex flex-col space-y-1 justify-end">
          <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-800 cursor-pointer pb-2">
            <input
              type="checkbox"
              checked={filters.hasBackorder === "true"}
              onChange={(e) =>
                handleChange("hasBackorder", e.target.checked ? "true" : "")
              }
            />
            ⚠ バックオーダー(引当不足)がある受注のみ
          </label>
        </div>
        <div className="flex flex-col space-y-1 justify-end">
          <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-800 cursor-pointer pb-2">
            <input
              type="checkbox"
              checked={filters.hasUnrecognizedSales === "true"}
              onChange={(e) =>
                handleChange(
                  "hasUnrecognizedSales",
                  e.target.checked ? "true" : "",
                )
              }
            />
            📦 注残(売上計上が未済)がある受注のみ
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
