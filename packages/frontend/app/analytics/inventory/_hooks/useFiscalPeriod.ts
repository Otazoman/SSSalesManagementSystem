"use client";

import { useEffect, useState } from "react";
import { todayJst } from "shared/date/jst-date";
import { apiFetchShared } from "../../../_shared/hooks/use-api-fetch";
import { parseFiscalYearStartMonth, presetPeriod } from "../../sales/_lib/period-presets";

export interface PeriodValue {
  from: string;
  to: string;
}

/** 既定の期間: 今年度の開始日(会社設定の年度の開始月の 1 日)から今日まで。売上の分析の画面と同じ計算 */
export function defaultFiscalPeriod(startMonth: number): PeriodValue {
  return { from: presetPeriod("thisFiscalYear", startMonth).from, to: todayJst() };
}

// 会社設定の年度の開始月。読めるまでは 4 月始まり
function useFiscalYearStartMonth(): number {
  const [startMonth, setStartMonth] = useState(4);
  useEffect(() => {
    let cancelled = false;
    apiFetchShared<{ fiscal_year_start_month?: unknown }>("/api/company-settings")
      .then((settings) => {
        if (!cancelled) setStartMonth(parseFiscalYearStartMonth(settings?.fiscal_year_start_month));
      })
      .catch(() => {
        // 会社設定が読めない時は既定の 4 月のまま
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return startMonth;
}

/**
 * 期間の入力の状態。利用者が期間を変えるまでは今年度の既定の期間を使い(会社設定が読めたら、その開始月で計算し直す)、
 * 変えた後はその期間を使う。resetPeriod で既定の期間に戻る。
 */
export function useFiscalPeriod() {
  const startMonth = useFiscalYearStartMonth();
  const [edited, setEdited] = useState<PeriodValue | null>(null);
  return {
    period: edited ?? defaultFiscalPeriod(startMonth),
    setPeriod: setEdited,
    resetPeriod: () => setEdited(null),
  };
}
