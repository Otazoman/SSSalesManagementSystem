import { useState, useEffect, useCallback, useMemo } from "react";
import { StructureRecord, ItemLookup, BomParentLookup } from "../_types";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import { getPeriodStatus } from "./bom-date";
import type { BomPageState } from "./useBomPageState";

interface UseBomStructureListProps {
  canRead: boolean;
  page: BomPageState;
}

// 品目構成の一覧(検索・状態/期間フィルタ・並び順)と、画面で使う品目・親品番のマスタ候補の読み込み
export function useBomStructureList({ canRead, page }: UseBomStructureListProps) {
  const {
    searchParentId,
    setSearchParentId,
    searchChildId,
    setSearchChildId,
    filterStatus,
    filterPeriod,
    sortKeys,
  } = page;

  const [structures, setStructures] = useState<StructureRecord[]>([]);
  const [allItems, setAllItems] = useState<ItemLookup[]>([]);
  const [bomParents, setBomParents] = useState<BomParentLookup[]>([]);

  const loadLookups = useCallback(async () => {
    if (!canRead) return;
    try {
      const [allItemsData, bomParentsData] = await Promise.all([
        apiFetch<ItemLookup[]>("/api/products"),
        apiFetch<BomParentLookup[]>("/api/item-structures/active-parents"),
      ]);
      setAllItems(allItemsData);
      setBomParents(bomParentsData);
    } catch (e) {
      console.error("マスタデータの取得失敗", e);
    }
  }, [canRead]);

  useEffect(() => {
    void loadLookups();
  }, [loadLookups]);

  // 💡 statusはあえてサーバー側フィルタに含めない。structuresは商品構成ツリー(孫部品以下の
  // 再帰展開)の元データとしても使われており、ここでステータス絞り込みをかけると
  // 経路の途中で別ステータスの構成に当たった時点でツリーが途切れてしまう。
  // ステータス絞り込みは下のdisplayedStructures側でクライアント側フィルタとして適用する。
  // BUG-031: 入力のたびに検索しないよう、少し待ってから検索する
  const debouncedParentId = useDebouncedValue(searchParentId);
  const debouncedChildId = useDebouncedValue(searchChildId);
  const syncStructures = useCallback(async () => {
    if (!canRead) return;
    const params = new URLSearchParams({
      parentItemId: debouncedParentId,
      childItemId: debouncedChildId,
    });
    if (sortKeys.length > 0) {
      params.set("sortBy", sortKeys.map((s) => s.key).join(","));
      params.set("sortOrder", sortKeys.map((s) => s.direction).join(","));
    }
    try {
      const data = await apiFetch<StructureRecord[]>(
        `/api/item-structures?${params.toString()}`,
      );
      setStructures(data);
    } catch (e) {
      console.error(e);
    }
  }, [debouncedParentId, debouncedChildId, canRead, sortKeys]);

  useEffect(() => {
    void syncStructures();
  }, [syncStructures]);

  const displayedStructures = useMemo(() => {
    return structures.filter((s) => {
      if (filterStatus && filterStatus !== "all" && s.status !== filterStatus) {
        return false;
      }
      const periodStatus = getPeriodStatus(s.validFrom, s.validTo);
      if (filterPeriod === "all") return true;
      return periodStatus.code === filterPeriod;
    });
  }, [structures, filterPeriod, filterStatus]);

  const totalCount = structures.length;
  const filteredCount = displayedStructures.length;

  const handleClearSearch = useCallback(() => {
    setSearchParentId("");
    setSearchChildId("");
  }, [setSearchParentId, setSearchChildId]);

  return {
    structures,
    allItems,
    bomParents,
    displayedStructures,
    totalCount,
    filteredCount,
    handleClearSearch,
    loadLookups,
    syncStructures,
  };
}
