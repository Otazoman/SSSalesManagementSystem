import React, { useState } from "react";
import {
  UserOption,
  SalesInvoiceSearchFilters,
} from "../_types";
import { PartnerSearchSelect } from "../../../_shared/ui/PartnerSearchSelect";
import type { PartnerListRow } from "../../../_shared/types/master-rows";

// 検索条件の取引先は、取引停止の取引先も含めて選べる(以前の一覧と同じ)
const FILTER_PARTNER_STATUSES = ["active", "temporary", "suspended"] as const;

interface SalesInvoiceSearchFormProps {
  userMaster: UserOption[];
  filters: SalesInvoiceSearchFilters;
  setFilters: React.Dispatch<React.SetStateAction<SalesInvoiceSearchFilters>>;
  onClear: () => void;
}

export function SalesInvoiceSearchForm({
  userMaster,
  filters,
  setFilters,
  onClear,
}: SalesInvoiceSearchFormProps) {
  const inputClass =
    "w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900 focus:bg-white focus:border-indigo-600 focus:outline-none transition-colors placeholder:text-slate-500 font-medium";

  const handleChange = (field: keyof SalesInvoiceSearchFilters, value: string) => {
    setFilters((prev) => ({ ...prev, [field]: value }));
  };

  // 品目の検索条件: 候補から選んだ品目の行(表示と選択中の値に使う)。検索の条件は品目名(含む)で送る
  // (売上の一覧の API は品目名での絞り込みのため)。条件をクリアして名前が変わったら選択も外れる

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
      <h2 className="text-xs font-bold text-slate-700 border-b pb-2 border-slate-100">
        🔍 売上データを絞り込み検索
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            売上管理コード
          </label>
          <input
            type="text"
            className={inputClass}
            placeholder="UR-から始まる番号"
            value={filters.id || ""}
            onChange={(e) => handleChange("id", e.target.value)}
          />
        </div>
        <div className="flex flex-col space-y-1">
          <label className="text-[10px] font-bold text-slate-800">
            売上件名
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
          <label htmlFor="sales-invoice-search-partner" className="text-[10px] font-bold text-slate-800">取引先</label>
          <PartnerSearchSelect
            id="sales-invoice-search-partner"
            placeholder="コード・名前で検索(空欄は全取引先)"
            types={["CUSTOMER", "BOTH"]}
            statuses={[...FILTER_PARTNER_STATUSES]}
            value={filters.partnerId || ""}
            onChange={(row: PartnerListRow | null) => handleChange("partnerId", row?.id ?? "")}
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
            <option value="SALE">通常売上</option>
            <option value="RETURN">返品</option>
            <option value="DISCOUNT">値引</option>
            <option value="CORRECTION">赤伝(訂正)</option>
          </select>
        </div>
        <div className="flex flex-col space-y-1">
          <label htmlFor="sales-invoice-search-item" className="text-[10px] font-bold text-slate-800">
            含まれる品目
          </label>
          {/* 品目名は部分一致で絞り込む(API の itemName)。候補一覧は出さず、入力した文字で絞る */}
          <input
            id="sales-invoice-search-item"
            type="text"
            className={inputClass}
            placeholder="品目名の一部を入力(空欄は全品目)"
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
