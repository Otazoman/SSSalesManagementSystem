import type { ItemStructureRecord } from "shared/master/item-structures";

// 品目構成(BOM)1件の型は packages/shared/src/master/item-structures.ts(Backend の応答の定義から作る)を使う
export type StructureRecord = ItemStructureRecord;

// 商品構成ツリーの多階層表示用ノード。孫部品以下も再帰的に展開できるよう、
// structuresの親子エッジ(StructureRecord)をツリー状に組み替えたもの。
export interface BomTreeNode extends StructureRecord {
  depth: number;
  // ルート(最上位の親品番)を1として、経路上の員数を掛け合わせた実効員数
  effectiveQuantity: number;
  // effectiveQuantity × childUnitPrice(このノード1件分の積算原価)
  effectiveSubTotal: number;
  children: BomTreeNode[];
}

export interface ItemLookup {
  id: string;
  name: string;
  status: string;
}

export interface BomParentLookup {
  id: string;
  name: string;
}

export type FilterPeriodType = "current" | "expired" | "future" | "all";

export interface PeriodStatus {
  code: "current" | "expired" | "future";
  label: string;
  className: string;
}
