"use client";

import { useState } from "react";
import { Button } from "../../../_shared/ui/Button";
import { formFieldInputClass, formFieldLabelClass } from "../../../_shared/ui/FormField";
import { productSearchUrl } from "../../../_shared/ui/ProductSearchSelect";
import { useMasterSearch } from "../../../_shared/hooks/use-master-search";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import type { ProductListRow } from "../../../_shared/types/master-rows";
import type { ItemOption, AssignmentDraft } from "../_lib/assignment-draft";
import { addToDraft, removeFromDraft, searchCandidates } from "../_lib/assignment-draft";

interface ItemAssignmentPanelProps {
  code: string;
  name: string;
  draft: AssignmentDraft;
  loading: boolean;
  /** 紐づけが読めたか。読めていない間・失敗した後は、品目の追加・外す・保存をさせない */
  loaded: boolean;
  dirty: boolean;
  busy: boolean;
  canUpdate: boolean;
  onChange: (draft: AssignmentDraft) => void;
  onSave: () => void;
  onClose: () => void;
}

/** 分類に紐づける品目の編集。品目コード・品目名で探して追加し、外す。保存で、この一覧の全体に置き換える */
export function ItemAssignmentPanel({
  code,
  name,
  draft,
  loading,
  loaded,
  dirty,
  busy,
  canUpdate,
  onChange,
  onSave,
  onClose,
}: ItemAssignmentPanelProps) {
  const [query, setQuery] = useState("");
  // 品目は全件を読まず、入力した文字で品目マスタを検索して候補にする(PERF-13。入力が止まってから検索する)
  const keyword = useDebouncedValue(query.trim(), 300);
  const search = useMasterSearch<ProductListRow>(
    canUpdate && loaded && !loading && keyword !== "" ? productSearchUrl(keyword, "all") : null,
  );
  const found: ItemOption[] = (search.page?.rows ?? []).map((row) => ({ id: row.id, name: row.name }));
  const candidates = searchCandidates(found, draft, query);

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4" aria-label={`分類「${name}」の品目`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900">
          分類「{name}」({code})の品目{" "}
          {loaded && !loading && <span className="text-xs font-normal text-slate-700">{draft.length} 件</span>}
        </h2>
        <Button size="sm" variant="secondary" onClick={onClose}>
          閉じる
        </Button>
      </div>
      {loading ? (
        <p className="text-sm text-slate-700">読み込み中…</p>
      ) : !loaded ? (
        <p className="text-sm text-slate-700">紐づけを読み込めませんでした。もう一度読み込むには、分類の一覧のボタンを押してください。</p>
      ) : (
        <>
          <div className="space-y-2">
            <label htmlFor="item-assign-search" className={formFieldLabelClass}>
              品目を探して追加(品目コード・品目名)
            </label>
            <input
              id="item-assign-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={!canUpdate}
              placeholder="品目コードか品目名"
              className={`${formFieldInputClass} placeholder-slate-500`}
            />
            {query.trim() !== "" && (
              <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded border border-slate-200">
                {search.loading && <li className="p-2 text-xs text-slate-700">検索中…</li>}
                {!search.loading && candidates.length === 0 && <li className="p-2 text-xs text-slate-700">該当する品目がありません</li>}
                {candidates.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2 p-2 text-sm text-slate-800">
                    <span>
                      <span className="font-mono">{item.id}</span> {item.name}
                    </span>
                    <Button size="sm" variant="secondary" disabled={!canUpdate || busy} onClick={() => onChange(addToDraft(draft, item))}>
                      追加
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {draft.length === 0 ? (
            <p className="text-sm text-slate-700">この分類に紐づく品目はまだありません。</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded border border-slate-200">
              {draft.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2 p-2 text-sm text-slate-800">
                  <span>
                    <span className="font-mono">{item.id}</span> {item.name}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!canUpdate || busy}
                    onClick={() => onChange(removeFromDraft(draft, item.id))}
                  >
                    外す
                  </Button>
                </li>
              ))}
            </ul>
          )}

        </>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={!canUpdate || !loaded || loading || !dirty || busy} onClick={onSave}>
          {busy ? "保存中..." : "紐づけを保存"}
        </Button>
        {loaded && dirty && <span className="text-xs text-slate-800">未保存の変更があります</span>}
        {!canUpdate && <span className="text-xs text-slate-700">紐づけを変える権限がありません(参照のみ)</span>}
      </div>
    </section>
  );
}
