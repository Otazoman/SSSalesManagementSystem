"use client";

import { useState, type ReactNode } from "react";
import { Modal } from "./Modal";
import { DocumentPickerList, type PickerRow } from "./DocumentPickerList";
import { useDocumentPicker } from "../hooks/use-document-picker";

// BUG-162: 伝票を1件だけ一覧から選ぶモーダル(番号または件名で探し、日付の新しい順に20件ずつ)。
// 選んだ後の処理は呼び出し側(onSelect)が持つ。使えない伝票は validate が理由を返し、このモーダルに出して選ばせない。

export interface DocumentSinglePickerModalProps<T> {
  title: string;
  /** 一覧の API(クエリを含んでよい。例 "/api/sales-invoices?partnerId=P1&documentType=SALE&status=APPROVED") */
  listUrl: string;
  /** 日付の列(例 "invoiceDate")。日付の新しい順に並べる */
  sortBy: string;
  toRow: (item: T) => PickerRow;
  onSelect: (item: T) => void;
  onClose: () => void;
  /** 選べない時は理由を返す(モーダルに出す)。null なら選べる */
  validate?: (item: T) => string | null;
  description?: ReactNode;
  /** 状態の絞り込み(カンマ区切り)。未指定なら絞らない(BUG-165) */
  status?: string;
}

export function DocumentSinglePickerModal<T extends { id: string }>({
  title,
  listUrl,
  sortBy,
  toRow,
  onSelect,
  onClose,
  validate,
  description,
  status,
}: DocumentSinglePickerModalProps<T>) {
  const picker = useDocumentPicker<T>({ listUrl, sortBy, status });
  const [error, setError] = useState("");

  return (
    <Modal title={title} size="2xl" onClose={onClose}>
      {error && (
        <div role="alert" className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-xs font-bold rounded-lg shrink-0">
          ⚠️ {error}
        </div>
      )}
      <div className="flex-1 overflow-y-auto">
        <DocumentPickerList<T>
          description={description}
          items={picker.items}
          toRow={toRow}
          onSelect={(item) => {
            const message = validate?.(item) ?? null;
            if (message) {
              setError(message);
              return;
            }
            onSelect(item);
          }}
          keyword={picker.keyword}
          onKeywordChange={picker.setKeyword}
          loading={picker.loading}
          error={picker.error}
          page={picker.page}
          totalPages={picker.totalPages}
          total={picker.total}
          onPageChange={picker.setPage}
        />
      </div>
    </Modal>
  );
}
