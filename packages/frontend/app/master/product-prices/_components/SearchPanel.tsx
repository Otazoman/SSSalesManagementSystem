"use client";

import { SearchPanelShell } from "../../../_shared/ui/SearchPanelShell";
import { formFieldInputClass } from "../../../_shared/ui/FormField";
import { ProductSearchSelect } from "../../../_shared/ui/ProductSearchSelect";
import { PartnerSearchSelect, type PartnerSearchStatus } from "../../../_shared/ui/PartnerSearchSelect";

// 取引先は全種別・全状態から候補検索で選ぶ(以前の全件の一覧と同じ候補範囲)
const ALL_PARTNER_STATUSES: PartnerSearchStatus[] = ["active", "temporary", "suspended"];
// 「標準単価設定(空欄)のみ」は、取引先の検索欄の値 STANDARD_PARTNER_VALUE で表す(backend の絞り込みの値と同じ)
const STANDARD_PARTNER_VALUE = "standard";

interface SearchPanelProps {
  searchItemId: string;
  setSearchItemId: (val: string) => void;
  searchPriceType: string;
  setSearchPriceType: (val: string) => void;
  searchPartnerId: string;
  setSearchPartnerId: (val: string) => void;
  searchStatus: string;
  setSearchStatus: (val: string) => void;
  onClear: () => void;
}

export function SearchPanel({
  searchItemId,
  setSearchItemId,
  searchPriceType,
  setSearchPriceType,
  searchPartnerId,
  setSearchPartnerId,
  searchStatus,
  setSearchStatus,
  onClear,
}: SearchPanelProps) {
  const standardOnly = searchPartnerId === STANDARD_PARTNER_VALUE;
  return (
    <SearchPanelShell
      title="🔍 単価設定を絞り込み検索"
      onClearSearch={onClear}
      columns={4}
    >
      <div className="flex flex-col space-y-1">
        <label className="text-[10px] font-bold text-slate-800">
          品目コード
        </label>
        <ProductSearchSelect
          ariaLabel="品目で絞り込み"
          placeholder="品目コード・名前で検索"
          value={searchItemId}
          onChange={(row) => setSearchItemId(row?.id ?? "")}
        />
      </div>
      <div className="flex flex-col space-y-1">
        <label className="text-[10px] font-bold text-slate-800">
          単価区分
        </label>
        <select
          className={`${formFieldInputClass} cursor-pointer`}
          value={searchPriceType}
          onChange={(e) => setSearchPriceType(e.target.value)}
        >
          <option value="">すべての単価区分</option>
          <option value="SALES">SALES (販売特値)</option>
          <option value="PURCHASE">PURCHASE (仕入特値)</option>
        </select>
      </div>
      <div className="flex flex-col space-y-1">
        <label className="text-[10px] font-bold text-slate-800">
          適用取引先
        </label>
        <PartnerSearchSelect
          ariaLabel="適用取引先で絞り込み"
          placeholder="すべての適用取引先(コード・名前で検索)"
          types="all"
          statuses={ALL_PARTNER_STATUSES}
          value={standardOnly ? "" : searchPartnerId}
          disabled={standardOnly}
          onChange={(row) => setSearchPartnerId(row?.id ?? "")}
        />
        <label className="mt-1 flex items-center gap-2 text-xs font-bold text-slate-800">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={standardOnly}
            onChange={(e) => setSearchPartnerId(e.target.checked ? STANDARD_PARTNER_VALUE : "")}
          />
          🌐 標準単価設定(空欄)のみ
        </label>
      </div>
      <div className="flex flex-col space-y-1">
        <label className="text-[10px] font-bold text-slate-800">
          ステータス
        </label>
        <select
          className={`${formFieldInputClass} cursor-pointer`}
          value={searchStatus}
          onChange={(e) => setSearchStatus(e.target.value)}
        >
          <option value="">すべてのステータス</option>
          <option value="temporary">仮登録</option>
          <option value="active">有効</option>
          <option value="suspended">無効</option>
        </select>
      </div>
    </SearchPanelShell>
  );
}
