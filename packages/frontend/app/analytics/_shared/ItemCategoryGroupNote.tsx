// 集計の単位が「品目の分類」の時の補足。分類ごとの合計は、複数の分類に入る品目を二重に数えるため、全体と一致しないことがある。
interface ItemCategoryGroupNoteProps {
  groupBy: string;
}

export const ITEM_CATEGORY_GROUP_NOTE =
  "1つの品目を複数の分類に入れている場合、それぞれの分類に数えるため、分類ごとの合計は全体の合計と一致しないことがあります。分類の無い品目は『未分類』にまとめます。無効にした分類は集計に使いません(無効の分類だけに入る品目も『未分類』になります)。";

/** 集計の単位が品目の分類の時だけ、上の注意を出す */
export function ItemCategoryGroupNote({ groupBy }: ItemCategoryGroupNoteProps) {
  if (groupBy !== "itemCategory") return null;
  return (
    <p role="note" className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-slate-800">
      {ITEM_CATEGORY_GROUP_NOTE}
    </p>
  );
}
