"use client";

import { ProductSearchSelect } from "../../../_shared/ui/ProductSearchSelect";
import type { ProductListRow } from "../../../_shared/types/master-rows";

interface ManualProductPickerProps {
  onSelect: (product: ProductListRow) => void;
}

/**
 * 商品のPC検索/選択(バーコードスキャン不可時の代替経路)。
 * 品目は全件を読まず、入力した文字で候補を検索する(PERF-13)。
 */
export function ManualProductPicker({ onSelect }: ManualProductPickerProps) {
  return (
    <div className="border border-slate-200 rounded-lg p-3 bg-white space-y-2">
      <span className="text-sm font-bold text-slate-800">⌨️ 品目をPC検索で選択</span>
      <ProductSearchSelect
        value=""
        ariaLabel="品目をPC検索で選択"
        placeholder="品目名・品目コードで検索"
        onChange={(row) => {
          if (row) onSelect(row);
        }}
      />
    </div>
  );
}
