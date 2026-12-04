// TSK-019: BomTreeViewer のテスト(親品番選択時の最新REV自動選択、REV切替、多階層ツリーの表示と旧構成の判定を確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BomTreeViewer } from "./BomTreeViewer";
import type { BomTreeNode, StructureRecord } from "../_types";

const structures = [
  { id: "s1", parentItemId: "P-001", revision: "2" },
  { id: "s2", parentItemId: "P-001", revision: "10" },
  { id: "s3", parentItemId: "P-001", revision: "10" },
  { id: "s4", parentItemId: "P-002", revision: "1" },
] as unknown as StructureRecord[];

const bomParents = [
  { id: "P-001", name: "親品A" },
  { id: "P-002", name: "親品B" },
];

const child: BomTreeNode = {
  id: "c1",
  parentItemId: "P-001",
  parentItemName: "親品A",
  childItemId: "C-001",
  childItemName: "子部品1",
  childItemStatus: "active",
  quantityRequired: 2,
  revision: "10",
  validFrom: "2020-01-01",
  validTo: null,
  memo: null,
  childUnitPrice: 100,
  subTotalCost: 200,
  status: "active",
  depth: 0,
  effectiveQuantity: 2,
  effectiveSubTotal: 200,
  children: [],
} as unknown as BomTreeNode;

const grandChild: BomTreeNode = {
  ...child,
  id: "c2",
  childItemId: "C-002",
  childItemName: "孫部品",
  quantityRequired: 3,
  validFrom: "2019-01-01",
  validTo: "2019-12-31",
  childUnitPrice: 50,
  depth: 1,
  effectiveQuantity: 6,
  effectiveSubTotal: 300,
  children: [],
} as unknown as BomTreeNode;

const parentWithChild: BomTreeNode = { ...child, children: [grandChild] };

function setup(overrides: Partial<Parameters<typeof BomTreeViewer>[0]> = {}) {
  const setTreeTargetParentId = vi.fn();
  const setTreeTargetRevision = vi.fn();
  render(
    <BomTreeViewer
      treeTargetParentId=""
      setTreeTargetParentId={setTreeTargetParentId}
      treeTargetRevision=""
      setTreeTargetRevision={setTreeTargetRevision}
      bomParents={bomParents}
      structures={structures}
      bomTree={[]}
      totalTreeBomCost={0}
      {...overrides}
    />,
  );
  return { setTreeTargetParentId, setTreeTargetRevision };
}

describe("BomTreeViewer", () => {
  it("親品番が未選択の場合は案内文を表示する", () => {
    setup();
    expect(screen.getByText(/対象品目を選択すると/)).toBeInTheDocument();
    expect(screen.queryByText(/のリビジョン履歴/)).not.toBeInTheDocument();
  });

  it("親品番を選択すると最新(数値最大)のREVを自動でセットする", async () => {
    const { setTreeTargetParentId, setTreeTargetRevision } = setup();
    await userEvent.selectOptions(screen.getByRole("combobox"), "P-001");
    expect(setTreeTargetParentId).toHaveBeenCalledWith("P-001");
    expect(setTreeTargetRevision).toHaveBeenCalledWith("10");
  });

  it("選択中の親品番のREV一覧を重複なしで表示し、クリックでREVを切り替える", async () => {
    const { setTreeTargetRevision } = setup({
      treeTargetParentId: "P-001",
      treeTargetRevision: "10",
    });
    expect(screen.getByText(/親品A のリビジョン履歴/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /REV/ })).toHaveLength(2);

    await userEvent.click(screen.getByRole("button", { name: "REV 2" }));
    expect(setTreeTargetRevision).toHaveBeenCalledWith("2");
  });

  it("REVが無い親品番では登録済みリビジョンなしと表示する", () => {
    setup({ treeTargetParentId: "P-999", treeTargetRevision: "" });
    expect(screen.getByText("登録済みリビジョンなし")).toBeInTheDocument();
  });

  it("ツリーが空の場合はREVに該当するデータが無い旨を表示する", () => {
    setup({ treeTargetParentId: "P-001", treeTargetRevision: "10", bomTree: [] });
    expect(screen.getByText(/に該当するパーツ構成データが存在しません/)).toBeInTheDocument();
  });

  it("積算合計原価を3桁区切りで表示する", () => {
    setup({ treeTargetParentId: "P-001", treeTargetRevision: "10", totalTreeBomCost: 12300 });
    expect(screen.getByText("¥12,300")).toBeInTheDocument();
  });

  it("ツリーのノードを子部品・積算とともに表示し、孫部品は再帰的に描画する", () => {
    setup({
      treeTargetParentId: "P-001",
      treeTargetRevision: "10",
      bomTree: [parentWithChild],
    });
    expect(screen.getByText("C-001")).toBeInTheDocument();
    expect(screen.getByText("子部品1")).toBeInTheDocument();
    expect(screen.getByText("C-002")).toBeInTheDocument();
    expect(screen.getByText("孫部品")).toBeInTheDocument();
    expect(screen.getByText("(累計 6)")).toBeInTheDocument();
  });

  it("期間が過ぎた構成には旧構成のバッジを表示する", () => {
    setup({
      treeTargetParentId: "P-001",
      treeTargetRevision: "10",
      bomTree: [parentWithChild],
    });
    expect(screen.getAllByText("旧構成")).toHaveLength(1);
  });

  it("単価と積算金額を表示する", () => {
    setup({
      treeTargetParentId: "P-001",
      treeTargetRevision: "10",
      bomTree: [child],
    });
    expect(screen.getByText("¥100")).toBeInTheDocument();
    expect(screen.getByText("積算: ¥200")).toBeInTheDocument();
  });
});
