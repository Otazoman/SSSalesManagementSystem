import { SearchPanelShell } from "../../../_shared/ui/SearchPanelShell";
import { formFieldInputClass } from "../../../_shared/ui/FormField";
import { PartnerSearchSelect, type PartnerSearchStatus } from "../../../_shared/ui/PartnerSearchSelect";

const inputClass = formFieldInputClass;

interface SearchPanelProps {
  searchPartnerId: string;
  setSearchPartnerId: (id: string) => void;
  searchName: string;
  setSearchName: (name: string) => void;
}
// 取引先は全種別・全状態から候補検索で選ぶ(以前の全件の一覧と同じ候補範囲)
const ALL_PARTNER_STATUSES: PartnerSearchStatus[] = ["active", "temporary", "suspended"];

export function SearchPanel({
  searchPartnerId,
  setSearchPartnerId,
  searchName,
  setSearchName,
}: SearchPanelProps) {
  return (
    <SearchPanelShell title="🔍 取引先担当者を絞り込み検索" columns={2}>
      <div className="flex flex-col space-y-1">
        <label className="text-[10px] font-bold text-slate-800">
          取引先で絞り込み
        </label>
        <PartnerSearchSelect
          ariaLabel="取引先で絞り込み"
          placeholder="すべての取引先(コード・名前で検索)"
          types="all"
          statuses={ALL_PARTNER_STATUSES}
          value={searchPartnerId}
          onChange={(row) => setSearchPartnerId(row?.id ?? "")}
        />
      </div>
      <div className="flex flex-col space-y-1">
        <label className="text-[10px] font-bold text-slate-800">担当者名</label>
        <input
          type="text"
          className={inputClass}
          placeholder="名前を入力"
          value={searchName}
          onChange={(e) => setSearchName(e.target.value)}
        />
      </div>
    </SearchPanelShell>
  );
}
