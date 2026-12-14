"use client";

// 伝票の取引先名を、取引先の ID から引く(BUG-162: 伝票を一覧から選ぶ画面で、取引先の ID でなく名前を出すため)。
// 取引先マスタの一覧を、マスタの決まり(swr-presets.ts の MASTER_SWR_OPTIONS・5分)で読む。
// 停止中の取引先も名前を出せるよう status=all で読む。見つからない ID は ID のまま返す。
import { useCallback, useMemo } from "react";
import useSWR from "swr";
import { apiFetch } from "../hooks/use-api-fetch";
import { MASTER_SWR_OPTIONS } from "./swr-presets";

const PARTNER_NAMES_URL = "/api/partners?status=all";

interface PartnerNameRow {
  id: string;
  name: string;
}

/** 取引先の ID から名前を返す関数を返す。ID が無い時は null、見つからない時は ID そのもの */
export function usePartnerNameLookup(): (partnerId: string | null | undefined) => string | null {
  const { data } = useSWR<PartnerNameRow[]>(
    PARTNER_NAMES_URL,
    (url: string) => apiFetch<PartnerNameRow[]>(url),
    MASTER_SWR_OPTIONS,
  );
  // 応答が配列でない時(取得の失敗など)は名前を引けないだけにし、描画は止めない
  const names = useMemo(
    () => new Map((Array.isArray(data) ? data : []).map((partner) => [partner.id, partner.name])),
    [data],
  );
  return useCallback(
    (partnerId) => {
      if (!partnerId) return null;
      return names.get(partnerId) ?? partnerId;
    },
    [names],
  );
}
