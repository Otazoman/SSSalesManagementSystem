import { useState, useCallback } from "react";
import type { FilterPeriodType } from "../_types";

interface UseBomPageStateProps {
  isItemStructureWfEnabled: boolean;
}

// 画面全体で共有する state(検索条件・並び順・ツリー対象・送信中・メッセージ)。
// effect を持たないため、他の hook より先に呼んでも効果の順序は変わらない
export function useBomPageState({ isItemStructureWfEnabled }: UseBomPageStateProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [searchParentId, setSearchParentId] = useState("");
  const [searchChildId, setSearchChildId] = useState("");
  const [filterStatus, setFilterStatus] = useState<string>(
    isItemStructureWfEnabled ? "temporary" : "active",
  );
  const [treeTargetParentId, setTreeTargetParentId] = useState("");
  const [treeTargetRevision, setTreeTargetRevision] = useState("1.0");
  const [filterPeriod, setFilterPeriod] = useState<FilterPeriodType>("all");

  // ヘッダクリックソート(追加要望D)。structuresの取得順序を変えるだけなので、ツリー(フィルタベース)には影響しない。
  // 追加要望J-1-a(複合ソート): Shift+クリック(additive)で複数キーを追加できるよう、
  // `_shared/hooks/use-paginated-list.ts`と同じ設計(キー配列)に合わせる
  const [sortKeys, setSortKeys] = useState<{ key: string; direction: "asc" | "desc" }[]>([]);
  const setSort = useCallback((key: string, additive = false) => {
    setSortKeys((prev) => {
      if (additive) {
        const index = prev.findIndex((s) => s.key === key);
        if (index === -1) return [...prev, { key, direction: "asc" }];
        return prev.map((s, i) =>
          i === index ? { key, direction: s.direction === "asc" ? "desc" : "asc" } : s,
        );
      }
      const isOnlyKey = prev.length === 1 && prev[0].key === key;
      return isOnlyKey
        ? [{ key, direction: prev[0].direction === "asc" ? "desc" : "asc" }]
        : [{ key, direction: "asc" }];
    });
  }, []);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  return {
    isSubmitting,
    setIsSubmitting,
    searchParentId,
    setSearchParentId,
    searchChildId,
    setSearchChildId,
    filterStatus,
    setFilterStatus,
    treeTargetParentId,
    setTreeTargetParentId,
    treeTargetRevision,
    setTreeTargetRevision,
    filterPeriod,
    setFilterPeriod,
    sortKeys,
    setSort,
    message,
    setMessage,
    error,
    setError,
  };
}

export type BomPageState = ReturnType<typeof useBomPageState>;
