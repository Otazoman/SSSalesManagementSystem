"use client";

import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import type { DealGroup } from "../_types";

// 商談グループ(REQ-034)の一覧と、登録・名前の変更・削除。一覧・入力欄・管理モーダルで同じキーを読む
export const DEAL_GROUPS_KEY = "/api/sales-deals/groups";

const NO_GROUPS: DealGroup[] = [];

export function useDealGroups(enabled: boolean) {
  const { mutate } = useSWRConfig();
  const { data, isValidating } = useSWR<DealGroup[]>(
    enabled ? DEAL_GROUPS_KEY : null,
    (url: string) => swrFetcher(url) as Promise<DealGroup[]>,
    DOCUMENT_SWR_OPTIONS,
  );

  // 変更の後は、同じキーを読んでいる画面(一覧・入力欄)すべてに反映させる
  const reload = () => mutate(DEAL_GROUPS_KEY);

  const createGroup = async (name: string): Promise<string> => {
    const res = await apiFetch<{ id: string }>(DEAL_GROUPS_KEY, {
      method: "POST",
      json: { name },
      defaultErrorMessage: "商談グループの登録に失敗しました",
    });
    await reload();
    return res.id;
  };

  const renameGroup = async (id: string, name: string) => {
    await apiFetch(`${DEAL_GROUPS_KEY}/${id}`, {
      method: "PUT",
      json: { name },
      defaultErrorMessage: "商談グループの名前の変更に失敗しました",
    });
    await reload();
  };

  const removeGroup = async (id: string) => {
    await apiFetch(`${DEAL_GROUPS_KEY}/${id}`, {
      method: "DELETE",
      defaultErrorMessage: "商談グループの削除に失敗しました",
    });
    await reload();
  };

  return {
    groups: data ?? NO_GROUPS,
    loading: isValidating,
    reload,
    createGroup,
    renameGroup,
    removeGroup,
  };
}
