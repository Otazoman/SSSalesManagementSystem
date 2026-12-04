import { StructureRecord, BomTreeNode } from "../_types";

// 循環参照(データ不整合でA→B→Aのような構成が登録された場合)による無限再帰を避けるための上限
export const MAX_BOM_TREE_DEPTH = 10;

// 対象品番+リビジョンの直下の子部品一覧(structuresから抽出)を、孫部品以下も含めて
// 再帰的にツリー化する。各子部品自身の構成展開には、その品目に登録されている
// 最新(数値最大)リビジョンを採用する(親ツリー選択時のリビジョン自動選択と同じ基準)。
export function buildBomTree(
  parentItemId: string,
  revision: string,
  allStructures: StructureRecord[],
  parentEffectiveQuantity: number,
  depth: number,
  ancestorItemIds: Set<string>,
): BomTreeNode[] {
  if (depth >= MAX_BOM_TREE_DEPTH) return [];

  const directChildren = allStructures.filter(
    (s) => s.parentItemId === parentItemId && s.revision === revision,
  );

  return directChildren.map((node) => {
    const effectiveQuantity = parentEffectiveQuantity * node.quantityRequired;
    const effectiveSubTotal = effectiveQuantity * (node.childUnitPrice || 0);

    // 循環参照ガード: 既にこの経路上に出現した品目は展開しない
    let children: BomTreeNode[] = [];
    if (!ancestorItemIds.has(node.childItemId)) {
      const childRevisions = Array.from(
        new Set(
          allStructures
            .filter((s) => s.parentItemId === node.childItemId)
            .map((s) => s.revision),
        ),
      );
      if (childRevisions.length > 0) {
        const latestChildRevision = childRevisions.sort((a, b) =>
          b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" }),
        )[0];
        children = buildBomTree(
          node.childItemId,
          latestChildRevision,
          allStructures,
          effectiveQuantity,
          depth + 1,
          new Set(ancestorItemIds).add(node.childItemId),
        );
      }
    }

    return { ...node, depth, effectiveQuantity, effectiveSubTotal, children };
  });
}

export function flattenBomTree(nodes: BomTreeNode[]): BomTreeNode[] {
  return nodes.flatMap((n) => [n, ...flattenBomTree(n.children)]);
}
