// 分類に紐づける品目の編集中の一覧(追加・削除・検索)。画面とテストで同じ処理を使う。

export interface ItemOption {
  id: string;
  name: string;
}

/** 紐づけの編集中の一覧(品目コード → 品目名)。追加した順を保つ */
export type AssignmentDraft = ItemOption[];

/** 紐づけの一覧を、編集中の一覧にする(同じ品目は1件にまとめる) */
export function draftFrom(items: ItemOption[]): AssignmentDraft {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

/** 品目を追加する(既に入っていれば変えない) */
export function addToDraft(draft: AssignmentDraft, item: ItemOption): AssignmentDraft {
  return draft.some((d) => d.id === item.id) ? draft : [...draft, item];
}

/** 品目を外す */
export function removeFromDraft(draft: AssignmentDraft, itemId: string): AssignmentDraft {
  return draft.filter((d) => d.id !== itemId);
}

/** 品目コードか品目名に検索語を含む品目を、まだ入っていないものから返す(最大件数まで) */
export function searchCandidates(all: ItemOption[], draft: AssignmentDraft, query: string, limit = 50): ItemOption[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [];
  const inDraft = new Set(draft.map((d) => d.id));
  return all
    .filter((item) => !inDraft.has(item.id) && (item.id.toLowerCase().includes(q) || item.name.toLowerCase().includes(q)))
    .slice(0, limit);
}

/** 編集中の一覧が保存済みの一覧と違うか(保存ボタンの活性・離脱の確認に使う) */
export function isDraftChanged(saved: AssignmentDraft, draft: AssignmentDraft): boolean {
  if (saved.length !== draft.length) return true;
  const savedIds = new Set(saved.map((s) => s.id));
  return draft.some((d) => !savedIds.has(d.id));
}
