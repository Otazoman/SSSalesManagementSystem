"use client";

import type { ChangeEvent } from "react";
import type { InventoryOpeningCostRow } from "shared/accounting/inventory-cost-closing";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { useCsvImport } from "../../../_shared/hooks/use-csv-import";
import { Button } from "../../../_shared/ui/Button";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import { formatJstDateTime, formatUnitCost } from "../_lib/format";
import { INVENTORY_COST_CLOSING_API } from "../_hooks/useInventoryCostClosing";

interface Props {
  openingCosts: InventoryOpeningCostRow[] | null;
  canUpdate: boolean;
  busy: boolean;
  onChanged: () => Promise<void> | void;
  onMessage: (message: string) => void;
  onError: (message: string) => void;
}

const TH = "px-3 py-2 text-xs font-bold text-slate-800 whitespace-nowrap";
const TD = "px-3 py-2 text-xs text-slate-800 whitespace-nowrap";

// 期首の単価: 最初に締める月の前月末の在庫の単価。CSV の取込と、締めるときの自動計算の2つがある
export function OpeningCostPanel({ openingCosts, canUpdate, busy, onChanged, onMessage, onError }: Props) {
  const confirm = useConfirm();
  const { importCsv, importing } = useCsvImport({ onSuccess: onChanged, onMessage, onError });
  const { download, downloading } = useCsvDownload({ fileNamePrefix: "inventory_opening_costs", onError });

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ok = await confirm(
      `CSV [ ${file.name} ] を取り込みます。\n品目コードごとの期首の単価を登録・更新します(既存の単価は上書きされます)。\n取り込んだ単価は、最初に締めた月を締め直した時(まだ締めていなければ最初の締めから)使われます。よろしいですか？`,
    );
    if (!ok) {
      e.target.value = "";
      return;
    }
    await importCsv(`${INVENTORY_COST_CLOSING_API}/opening-costs/bulk-register`, e);
  };

  return (
    <section className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
      <h2 className="text-sm font-bold text-slate-900">期首の単価</h2>
      <div className="text-xs text-slate-800 space-y-1">
        <p>
          期首の単価は、最初に締める月の前月末の在庫に使う単価です。出どころは2つあります。
        </p>
        <p>
          <span className="font-bold">自動(AUTO)</span>: 締めるときに、その品目の最後の承認済みの仕入の単価を使います(仕入が無ければ、その月の平均の仕入単価)。
        </p>
        <p>
          <span className="font-bold">CSV(取込)</span>: CSV で取り込んだ単価です。自動より優先します。取り込んだ単価は、最初に締めた月を締め直した時(まだ締めていなければ最初の締めから)反映されます。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          onClick={() => download(`${INVENTORY_COST_CLOSING_API}/opening-costs/csv-download`)}
          disabled={downloading}
        >
          {downloading ? "出力中..." : "期首の単価をCSVで出力"}
        </Button>
        <label
          className={`inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 ${
            !canUpdate || busy || importing ? "opacity-50 pointer-events-none" : "cursor-pointer hover:bg-slate-50"
          }`}
        >
          {importing ? "取込中..." : "CSVで取り込む(品目コード・単価)"}
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleFile} disabled={!canUpdate || busy} />
        </label>
      </div>
      {!canUpdate && <p className="text-xs text-slate-700">CSV の取込には、この画面の更新の権限が必要です。</p>}
      <p className="text-xs text-slate-700">
        CSV の形式: 1行目に見出し(itemId,unitCost)、2行目以降に 品目コード・単価 を入れます。出力したCSVをそのまま取り込めます。
      </p>

      {openingCosts === null ? (
        <p className="text-sm text-slate-700">読み込み中...</p>
      ) : openingCosts.length === 0 ? (
        <p className="text-sm text-slate-700">期首の単価はまだありません。</p>
      ) : (
        <TableScroll minWidth={640}>
          <div className="max-h-[480px] overflow-y-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50 sticky top-0">
                <tr>
                  <th className={TH}>品目コード</th>
                  <th className={TH}>品目</th>
                  <th className={TH}>単価</th>
                  <th className={TH}>出どころ</th>
                  <th className={TH}>更新日時(日本時間)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {openingCosts.map((row) => (
                  <tr key={row.itemId}>
                    <td className={TD}>{row.itemId}</td>
                    <td className={TD}>{row.itemName ?? "(品目マスタに無し)"}</td>
                    <td className={`${TD} text-right tabular-nums`}>{formatUnitCost(row.unitCost)}</td>
                    <td className={TD}>{row.source === "CSV" ? "CSV" : "自動(AUTO)"}</td>
                    <td className={TD}>{formatJstDateTime(row.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TableScroll>
      )}
    </section>
  );
}
