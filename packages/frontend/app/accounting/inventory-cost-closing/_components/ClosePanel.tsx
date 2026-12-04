"use client";

import { useState } from "react";
import type { InventoryCostClosingStatus } from "shared/accounting/inventory-cost-closing";
import { Button } from "../../../_shared/ui/Button";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { formatMonthLabel } from "../_lib/format";

interface Props {
  status: InventoryCostClosingStatus;
  canUpdate: boolean;
  busy: boolean;
  onClose: (month: string) => void;
}

const INPUT_CLASS =
  "border border-slate-300 rounded-lg px-3 py-2 text-base sm:text-xs bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-400";

// 月を締める。最初の1回は月を選ぶ(締められるのは今月の前月まで)。以後は締めた月の翌月を締める
export function ClosePanel({ status, canUpdate, busy, onClose }: Props) {
  const confirm = useConfirm();
  const [firstMonth, setFirstMonth] = useState(status.closableUntilMonth);
  const target = status.hasClosing ? status.nextMonth : firstMonth || null;
  const closable = target !== null && target <= status.closableUntilMonth;
  const disabled = !canUpdate || busy || !closable;

  const handleClose = async () => {
    if (!target) return;
    const ok = await confirm(
      `${formatMonthLabel(target)} を締めます。\n締めた月の単価が計算されて保存されます。締めた後に仕入を変えた場合は、締め直してください。\nよろしいですか？`,
    );
    if (ok) onClose(target);
  };

  return (
    <section className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
      <h2 className="text-sm font-bold text-slate-900">月を締める</h2>
      {!status.hasClosing && (
        <p className="text-xs text-slate-700">
          まだ1か月も締めていません。最初に締める月を選んでください(以後は、締めた月の翌月だけを締められます。期首の単価は、その時点の単価の CSV か自動計算を使います)。
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {status.hasClosing ? (
          <p className="text-sm text-slate-800">
            次に締める月: <span className="font-bold text-slate-900">{target ? formatMonthLabel(target) : "なし"}</span>
          </p>
        ) : (
          <label className="text-xs font-bold text-slate-800 flex flex-col gap-1">
            最初に締める月
            <input
              type="month"
              className={INPUT_CLASS}
              value={firstMonth}
              max={status.closableUntilMonth}
              onChange={(e) => setFirstMonth(e.target.value)}
              disabled={!canUpdate || busy}
            />
          </label>
        )}
        <Button type="button" variant="primary" onClick={handleClose} disabled={disabled}>
          {target ? `${formatMonthLabel(target)} を締める` : "締める月がありません"}
        </Button>
      </div>
      {target && !closable && (
        <p className="text-xs text-rose-700">
          {formatMonthLabel(target)} は締められません(締められるのは {formatMonthLabel(status.closableUntilMonth)} までです)。
        </p>
      )}
      {!canUpdate && <p className="text-xs text-slate-700">締めるには、この画面の更新の権限が必要です。</p>}
    </section>
  );
}
