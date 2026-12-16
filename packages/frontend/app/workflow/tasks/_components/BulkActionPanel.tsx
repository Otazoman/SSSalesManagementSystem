import React from "react";
import { Button } from "../../../_shared/ui/Button";
import { formFieldInputClass } from "../../../_shared/ui/FormField";
import { SelectionBar, type SelectAllProps } from "../../../_shared/ui/SelectionBar";

interface BulkActionPanelProps {
  selectedCount: number;
  onClearSelection: () => void;
  bulkComment: string;
  isProcessing: boolean;
  onCommentChange: (value: string) => void;
  onBulkAction: (actionType: "bulk-approve" | "bulk-remand") => void;
  /** 条件に合う全件を選択(行がある時だけ渡す) */
  selectAll?: SelectAllProps;
}

export function BulkActionPanel({
  selectedCount,
  onClearSelection,
  bulkComment,
  isProcessing,
  onCommentChange,
  onBulkAction,
  selectAll,
}: BulkActionPanelProps) {
  return (
    <div className="p-4 bg-indigo-50/50 border border-indigo-100 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div className="flex flex-col gap-2 text-xs md:flex-row md:items-center md:gap-3">
        <SelectionBar count={selectedCount} onClear={onClearSelection} selectAll={selectAll} />
        <input
          type="text"
          className={`${formFieldInputClass} md:w-64`}
          placeholder="一括処理時のコメント(任意)"
          value={bulkComment}
          onChange={(e) => onCommentChange(e.target.value)}
          disabled={isProcessing}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 md:flex">
        <Button
          variant="success"
          onClick={() => onBulkAction("bulk-approve")}
          disabled={selectedCount === 0 || isProcessing}
        >
          🚀 一括承認する
        </Button>
        <Button
          variant="danger"
          onClick={() => onBulkAction("bulk-remand")}
          disabled={selectedCount === 0 || isProcessing}
        >
          ↩️ 一括差戻しする
        </Button>
      </div>
    </div>
  );
}
