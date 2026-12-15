// 商談の取引先を選ぶ欄の共通の決まり(商談画面の一覧の絞り込みと、商談の登録・編集の両方で使う)。
// 候補は「見込み客・顧客・両方」の有効な取引先。見込み客の行には表示名に「(見込み客)」を付ける。
import type { PartnerListRow } from "../../../_shared/types/master-rows";
import type { PartnerSearchStatus, PartnerSearchType } from "../../../_shared/ui/PartnerSearchSelect";

export const DEAL_PARTNER_TYPES: PartnerSearchType[] = ["PROSPECT", "CUSTOMER", "BOTH"];
export const DEAL_PARTNER_STATUSES: PartnerSearchStatus[] = ["active"];

export function dealPartnerLabel(row: PartnerListRow): string {
  const base = [row.id, row.name].filter((s) => s !== "").join(" ");
  return row.type === "PROSPECT" ? `${base}(見込み客)` : base;
}
