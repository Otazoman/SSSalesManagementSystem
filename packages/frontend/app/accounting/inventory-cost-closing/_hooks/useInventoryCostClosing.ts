"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  InventoryCostClosingResult,
  InventoryCostClosingStatus,
  InventoryOpeningCostRow,
} from "shared/accounting/inventory-cost-closing";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";

export const INVENTORY_COST_CLOSING_API = "/api/inventory-cost-closing";

/** 締め・締め直し・明細・期首の単価の読み込みと、画面の状態(メッセージ・処理中) */
export function useInventoryCostClosing(enabled: boolean) {
  const [status, setStatus] = useState<InventoryCostClosingStatus | null>(null);
  const [openingCosts, setOpeningCosts] = useState<InventoryOpeningCostRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [nextStatus, nextOpening] = await Promise.all([
        apiFetch<InventoryCostClosingStatus>(`${INVENTORY_COST_CLOSING_API}/status`, {
          defaultErrorMessage: "締めの状況の取得に失敗しました",
        }),
        apiFetch<InventoryOpeningCostRow[]>(`${INVENTORY_COST_CLOSING_API}/opening-costs`, {
          defaultErrorMessage: "期首の単価の取得に失敗しました",
        }),
      ]);
      setStatus(nextStatus);
      setOpeningCosts(nextOpening);
    } catch (err) {
      setError(err instanceof Error ? err.message : "読み込みに失敗しました");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void (async () => {
      await reload();
    })();
  }, [enabled, reload]);

  /** 処理中の表示・エラーの表示を共通にした実行 */
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "処理に失敗しました");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  /** 月を締める(最初の1回は月を指定。以後は締めた月の翌月) */
  const closeMonth = (month: string) =>
    run(async () => {
      const result = await apiFetch<InventoryCostClosingResult>(`${INVENTORY_COST_CLOSING_API}/close`, {
        method: "POST",
        json: { month },
        defaultErrorMessage: "締めに失敗しました",
      });
      setMessage(result.message);
      await reload();
    });

  /**
   * 締めた月を締め直す(その月以降の締めた月を古い順に計算し直す)。
   * サーバーは一度に少しずつ計算するため、続きがある間は nextMonth を渡して繰り返し、進み具合を表示する。
   */
  const recloseFrom = (fromMonth: string) =>
    run(async () => {
      let next: string | null = fromMonth;
      let done = 0;
      while (next !== null) {
        setProgress(`締め直しを計算しています(${done} か月まで完了)...`);
        const result: InventoryCostClosingResult = await apiFetch<InventoryCostClosingResult>(
          `${INVENTORY_COST_CLOSING_API}/reclose`,
          { method: "POST", json: { fromMonth: next }, defaultErrorMessage: "締め直しに失敗しました" },
        );
        if (result.processedMonths.length === 0) break;
        done += result.processedMonths.length;
        next = result.nextMonth;
      }
      setMessage(`${fromMonth} から最後に締めた月まで、締め直しが完了しました(${done} か月)`);
      await reload();
    });

  return {
    status,
    openingCosts,
    loading,
    busy,
    progress,
    message,
    error,
    setMessage,
    setError,
    reload,
    closeMonth,
    recloseFrom,
  };
}
