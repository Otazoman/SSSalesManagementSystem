"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";

// 絞り込みの選択肢(取引先・品目・倉庫)。取得に失敗しても画面は使えるように、空の一覧にする
export interface MasterOption {
  id: string;
  name: string;
}

export function useAnalyticsMasters(enabled: boolean) {
  const [partners, setPartners] = useState<MasterOption[]>([]);
  const [items, setItems] = useState<MasterOption[]>([]);
  const [warehouses, setWarehouses] = useState<MasterOption[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([
      fetchPartnersOfTypes<MasterOption>(["CUSTOMER", "BOTH"]).catch(() => []),
      apiFetch<MasterOption[]>("/api/products").catch(() => []),
      apiFetch<MasterOption[]>("/api/warehouses").catch(() => []),
    ]).then(([p, i, w]) => {
      if (cancelled) return;
      setPartners(p);
      setItems(i);
      setWarehouses(w);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { partners, items, warehouses };
}
