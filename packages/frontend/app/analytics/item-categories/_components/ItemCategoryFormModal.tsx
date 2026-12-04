"use client";

import { useState, type FormEvent } from "react";
import { Modal } from "../../../_shared/ui/Modal";
import { FormActions } from "../../../_shared/ui/FormActions";
import { FormField, formFieldInputClass } from "../../../_shared/ui/FormField";
import { FormGrid } from "../../../_shared/ui/FormGrid";
import type { CreateItemCategoryInput, ItemCategoryRecord, UpdateItemCategoryInput } from "shared/analytics/item-categories";

interface ItemCategoryFormModalProps {
  /** 編集する分類(省略時は新規登録) */
  editing?: ItemCategoryRecord | null;
  busy: boolean;
  onClose: () => void;
  onCreate: (input: CreateItemCategoryInput) => Promise<boolean>;
  onUpdate: (code: string, input: UpdateItemCategoryInput) => Promise<boolean>;
}

const FORM_ID = "item-category-form";

/** 分類の登録・編集のモーダル。分類コードは登録の時だけ入れ、編集では変えない */
export function ItemCategoryFormModal({ editing, busy, onClose, onCreate, onUpdate }: ItemCategoryFormModalProps) {
  const [code, setCode] = useState(editing?.code ?? "");
  const [name, setName] = useState(editing?.name ?? "");
  const [sortOrder, setSortOrder] = useState(String(editing?.sortOrder ?? 0));
  const [isActive, setIsActive] = useState(editing?.isActive ?? true);
  const [memo, setMemo] = useState(editing?.memo ?? "");
  const isEdit = Boolean(editing);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const base = { name, sortOrder: Number(sortOrder), isActive, memo: memo.trim() === "" ? null : memo };
    const ok = editing ? await onUpdate(editing.code, base) : await onCreate({ code, ...base });
    if (ok) onClose();
  };

  return (
    <Modal
      title={editing ? `🏷️ 分類の編集 [${editing.code}]` : "🏷️ 分類の新規登録"}
      onClose={onClose}
      size="lg"
      warnOnDiscard
      discardResetKey={editing?.code ?? "new"}
    >
      <form id={FORM_ID} onSubmit={handleSubmit} className="space-y-4">
        <FormGrid cols={2}>
          <FormField label="分類コード" required hint="登録後は変えられません(最大20文字)">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-label="分類コード"
              disabled={isEdit}
              maxLength={20}
              required
              className={formFieldInputClass}
            />
          </FormField>
          <FormField label="分類名" required>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="分類名"
              required
              className={formFieldInputClass}
            />
          </FormField>
          <FormField label="並び順" hint="小さいほど先に表示">
            <input
              type="number"
              min={0}
              step={1}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              aria-label="並び順"
              required
              className={formFieldInputClass}
            />
          </FormField>
          <FormField label="有効">
            <label className="flex items-center gap-2 text-sm text-slate-800">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="h-4 w-4" />
              有効(無効の分類は新しい集計の選択肢に出しません)
            </label>
          </FormField>
        </FormGrid>
        <FormField label="メモ">
          <textarea
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            aria-label="メモ"
            rows={3}
            maxLength={1000}
            className={formFieldInputClass}
          />
        </FormField>
        <FormActions mode={isEdit ? "edit" : "create"} formId={FORM_ID} loading={busy} onCancel={onClose} />
      </form>
    </Modal>
  );
}
