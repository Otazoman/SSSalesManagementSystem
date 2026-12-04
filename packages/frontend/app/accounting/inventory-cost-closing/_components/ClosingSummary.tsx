"use client";

import type { InventoryCostClosingStatus } from "shared/accounting/inventory-cost-closing";
import { formatMonthLabel } from "../_lib/format";

interface Props {
  status: InventoryCostClosingStatus;
}

function Card({ label, value, sub, tone = "normal" }: { label: string; value: string; sub?: string; tone?: "normal" | "warning" }) {
  return (
    <div
      className={`bg-white p-4 rounded-xl border ${tone === "warning" ? "border-amber-300" : "border-slate-200"}`}
    >
      <p className="text-xs font-bold text-slate-800">{label}</p>
      <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">{value}</p>
      {sub && <p className="mt-1 text-xs text-slate-700">{sub}</p>}
    </div>
  );
}

// 締めの状況の要約(最後に締めた月・次に締める月・締められる最後の月・警告・期首の単価の件数)
export function ClosingSummary({ status }: Props) {
  const { hasClosing, latestClosedMonth, nextMonth, closableUntilMonth, warningCount, openingCosts } = status;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <Card
        label="最後に締めた月"
        value={hasClosing && latestClosedMonth ? formatMonthLabel(latestClosedMonth) : "まだ締めていません"}
      />
      <Card
        label="次に締める月"
        value={nextMonth ? formatMonthLabel(nextMonth) : "最初に締める月を選んでください"}
        sub={`締められるのは ${formatMonthLabel(closableUntilMonth)} まで(今月は締められません)`}
      />
      <Card
        label="締め直しの警告"
        value={warningCount > 0 ? `${warningCount} 件` : "なし"}
        sub={warningCount > 0 ? "締めた後に仕入が変わった月があります" : undefined}
        tone={warningCount > 0 ? "warning" : "normal"}
      />
      <Card
        label="期首の単価"
        value={`CSV ${openingCosts.csvCount} 件 / 自動 ${openingCosts.autoCount} 件`}
        sub="最初の締めで使う単価の件数"
      />
    </div>
  );
}
