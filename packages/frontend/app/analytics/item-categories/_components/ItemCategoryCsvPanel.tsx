"use client";

import type { ChangeEvent } from "react";
import { Button } from "../../../_shared/ui/Button";

interface ItemCategoryCsvPanelProps {
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  busy: boolean;
  downloading: boolean;
  importing: boolean;
  onDownloadCategories: () => void;
  onDownloadAssignments: () => void;
  onImportCategories: (e: ChangeEvent<HTMLInputElement>) => void;
  onImportAssignments: (e: ChangeEvent<HTMLInputElement>) => void;
}

const FILE_INPUT = "block w-full text-sm text-slate-800 file:mr-3 file:rounded file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-slate-800";

/** 分類と紐づけの CSV(出力・取込)。取込は分類コード(分類)・分類コードと品目コード(紐づけ)の2種類 */
export function ItemCategoryCsvPanel({
  canRead,
  canCreate,
  canUpdate,
  busy,
  downloading,
  importing,
  onDownloadCategories,
  onDownloadAssignments,
  onImportCategories,
  onImportAssignments,
}: ItemCategoryCsvPanelProps) {
  return (
    <section className="grid gap-4 rounded-lg border border-slate-200 bg-white p-4 md:grid-cols-2" aria-label="CSV の出力と取込">
      <div className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">分類の CSV</h2>
        <p className="text-xs text-slate-700">列は code(分類コード)・name(分類名)・sortOrder(並び順)・isActive(有効: true か false)・memo(メモ)。取込は code が同じ行を上書きし、無ければ登録します。</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="success" size="sm" disabled={!canRead || downloading} onClick={onDownloadCategories}>
            CSV ダウンロード
          </Button>
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label="分類の CSV を選ぶ"
            disabled={!canCreate || busy || importing}
            onChange={onImportCategories}
            className={FILE_INPUT}
          />
        </div>
      </div>
      <div className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">分類と品目の紐づけの CSV</h2>
        <p className="text-xs text-slate-700">列は categoryCode(分類コード)・itemId(品目コード)。取込は、CSV に出てきた分類ごとに紐づけを置き換えます(CSV に無い分類は変えません)。</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="success" size="sm" disabled={!canRead || downloading} onClick={onDownloadAssignments}>
            CSV ダウンロード
          </Button>
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label="紐づけの CSV を選ぶ"
            disabled={!canUpdate || busy || importing}
            onChange={onImportAssignments}
            className={FILE_INPUT}
          />
        </div>
      </div>
    </section>
  );
}
