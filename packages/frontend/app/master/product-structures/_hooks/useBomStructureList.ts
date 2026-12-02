import { useCallback, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
import { StructureRecord, ItemLookup, BomParentLookup } from "../_types";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import { getPeriodStatus } from "./bom-date";
import type { BomPageState } from "./useBomPageState";

interface UseBomStructureListProps {
  canRead: boolean;
  page: BomPageState;
}

/** SWR の読み込み関数(apiFetch と同じ動き) */
function fetchJson<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

const NO_STRUCTURES: StructureRecord[] = [];
const NO_ITEMS: ItemLookup[] = [];
const NO_BOM_PARENTS: BomParentLookup[] = [];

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

  const { mutate } = useSWRConfig();

  // 品目・親品番のマスタ候補(MASTER: 5分キャッシュ。保存の後は loadLookups で読み直す)
  const lookupsOptions = {
    ...MASTER_SWR_OPTIONS,
    onError: (e: unknown) => console.error("マスタデータの取得失敗", e),
  };
  const itemsKey = canRead ? "/api/products" : null;
  const bomParentsKey = canRead ? "/api/item-structures/active-parents" : null;
  const { data: allItemsData } = useSWR<ItemLookup[]>(
    itemsKey,
    fetchJson<ItemLookup[]>,
    lookupsOptions,
  );
  const { data: bomParentsData } = useSWR<BomParentLookup[]>(
    bomParentsKey,
    fetchJson<BomParentLookup[]>,
    lookupsOptions,
  );
  const allItems = allItemsData ?? NO_ITEMS;
  const bomParents = bomParentsData ?? NO_BOM_PARENTS;

  const loadLookups = useCallback(async () => {
    if (!canRead) return;
    await Promise.all([mutate(itemsKey), mutate(bomParentsKey)]);
  }, [canRead, mutate, itemsKey, bomParentsKey]);

  // 💡 statusはあえてサーバー側フィルタに含めない。structuresは商品構成ツリー(孫部品以下の
  // 再帰展開)の元データとしても使われており、ここでステータス絞り込みをかけると
  // 経路の途中で別ステータスの構成に当たった時点でツリーが途切れてしまう。
  // ステータス絞り込みは下のdisplayedStructures側でクライアント側フィルタとして適用する。
  // BUG-031: 入力のたびに検索しないよう、少し待ってから検索する
  const debouncedParentId = useDebouncedValue(searchParentId);
  const debouncedChildId = useDebouncedValue(searchChildId);
  const params = new URLSearchParams({
    parentItemId: debouncedParentId,
    childItemId: debouncedChildId,
  });
  if (sortKeys.length > 0) {
    params.set("sortBy", sortKeys.map((s) => s.key).join(","));
    params.set("sortOrder", sortKeys.map((s) => s.direction).join(","));
  }
  const structuresKey = canRead ? `/api/item-structures?${params.toString()}` : null;
  const { data: structuresData } = useSWR<StructureRecord[]>(
    structuresKey,
    fetchJson<StructureRecord[]>,
    {
      ...DOCUMENT_SWR_OPTIONS,
      onError: (e: unknown) => console.error(e),
    },
  );
  const structures = structuresData ?? NO_STRUCTURES;

  // 保存の後などに、今の条件の一覧を読み直す(以前の syncStructures と同じ)
  const syncStructures = useCallback(async () => {
    if (!structuresKey) return;
    await mutate(structuresKey);
  }, [structuresKey, mutate]);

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
