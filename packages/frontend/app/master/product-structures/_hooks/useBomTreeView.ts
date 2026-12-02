import { useMemo } from "react";
import { StructureRecord } from "../_types";
import { buildBomTree, flattenBomTree } from "./bom-tree";

interface UseBomTreeViewProps {
  structures: StructureRecord[];
  treeTargetParentId: string;
  treeTargetRevision: string;
}

// 選択中の親品番+リビジョンを起点にした、多階層のBOMツリーと実効原価の合計
export function useBomTreeView({
  structures,
  treeTargetParentId,
  treeTargetRevision,
}: UseBomTreeViewProps) {
  // 💡 孫部品以下も含めた多階層ツリー。以前は直下の子部品しか参照できなかったため、
  // 選択中の親品番+リビジョンを起点に、子部品自身の構成をさらに再帰的に展開する。
  const bomTree = useMemo(() => {
    if (!treeTargetParentId || !treeTargetRevision) return [];
    return buildBomTree(
      treeTargetParentId,
      treeTargetRevision,
      structures,
      1,
      0,
      new Set([treeTargetParentId]),
    );
  }, [structures, treeTargetParentId, treeTargetRevision]);

  // ツリー全階層分の実効原価(累積員数 × 単価)を合算する
  const totalTreeBomCost = useMemo(() => {
    return flattenBomTree(bomTree).reduce(
      (sum, node) => sum + (node.effectiveSubTotal || 0),
      0,
    );
  }, [bomTree]);

  return { bomTree, totalTreeBomCost };
}
