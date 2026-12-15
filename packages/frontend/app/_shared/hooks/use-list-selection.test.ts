import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useListSelection } from "./use-list-selection";

interface Row {
  id: string;
  status: string;
}

const row = (id: string, status = "APPROVED"): Row => ({ id, status });
const PAGE1 = [row("A"), row("B"), row("C")];
const PAGE2 = [row("D"), row("E")];

function setup(initialKey = "k1", isSelectable?: (r: Row) => boolean) {
  return renderHook(
    ({ resetKey }: { resetKey: string }) =>
      useListSelection<Row>({ getId: (r) => r.id, resetKey, isSelectable }),
    { initialProps: { resetKey: initialKey } },
  );
}

describe("useListSelection", () => {
  it("toggleで選択と解除を切り替え、件数とIDを返す", () => {
    const { result } = setup();
    act(() => result.current.toggle(PAGE1[0]));
    expect(result.current.isSelected("A")).toBe(true);
    expect(result.current.count).toBe(1);
    expect(result.current.selectedIds).toEqual(["A"]);

    act(() => result.current.toggle(PAGE1[0]));
    expect(result.current.isSelected("A")).toBe(false);
    expect(result.current.count).toBe(0);
  });

  it("ページを移っても選択を保持し、別ページの行も selectedRows に残す", () => {
    const { result, rerender } = setup();
    act(() => result.current.toggle(PAGE1[0]));
    act(() => result.current.toggle(PAGE1[1]));

    // 2ページ目に移った想定(呼び出し側は2ページ目の行だけを渡す)
    act(() => result.current.toggle(PAGE2[0]));
    rerender({ resetKey: "k1" });

    expect(result.current.selectedIds).toEqual(["A", "B", "D"]);
    expect(result.current.count).toBe(3);
    // 1ページ目の行の内容(スナップショット)も残っている
    expect(result.current.selectedRows.map((r) => r.id)).toEqual(["A", "B", "D"]);
    expect(result.current.isSelected("A")).toBe(true);
    expect(result.current.isSelected("E")).toBe(false);
  });

  it("resetKey が変わると選択を解除する", () => {
    const { result, rerender } = setup("k1");
    act(() => result.current.toggle(PAGE1[0]));
    act(() => result.current.toggle(PAGE2[0]));

    rerender({ resetKey: "k2" });
    expect(result.current.count).toBe(0);
    expect(result.current.selectedIds).toEqual([]);
  });

  it("resetKey を元に戻しても、以前の選択は復活しない", () => {
    const { result, rerender } = setup("k1");
    act(() => result.current.toggle(PAGE1[0]));

    rerender({ resetKey: "k2" });
    rerender({ resetKey: "k1" });
    expect(result.current.count).toBe(0);
  });

  it("resetKey が同じままなら選択は残る(ページ番号は resetKey に含めない前提)", () => {
    const { result, rerender } = setup("k1");
    act(() => result.current.toggle(PAGE1[0]));
    rerender({ resetKey: "k1" });
    expect(result.current.count).toBe(1);
  });

  it("togglePage: このページが全部選択済みでなければ、選択可能な行を全部選ぶ", () => {
    const { result } = setup();
    act(() => result.current.toggle(PAGE1[0]));
    act(() => result.current.togglePage(PAGE1));
    expect(result.current.selectedIds.sort()).toEqual(["A", "B", "C"]);
  });

  it("togglePage: このページが全部選択済みなら、このページの行だけ解除し、他ページの選択は残す", () => {
    const { result } = setup();
    act(() => result.current.toggle(PAGE2[0]));
    act(() => result.current.togglePage(PAGE1));
    act(() => result.current.togglePage(PAGE1));

    expect(result.current.selectedIds).toEqual(["D"]);
  });

  it("isPageAllSelected / isPageIndeterminate: 一部だけ選択中なら indeterminate", () => {
    const { result } = setup();
    expect(result.current.isPageAllSelected(PAGE1)).toBe(false);
    expect(result.current.isPageIndeterminate(PAGE1)).toBe(false);

    act(() => result.current.toggle(PAGE1[0]));
    expect(result.current.isPageAllSelected(PAGE1)).toBe(false);
    expect(result.current.isPageIndeterminate(PAGE1)).toBe(true);

    act(() => result.current.togglePage(PAGE1));
    expect(result.current.isPageAllSelected(PAGE1)).toBe(true);
    expect(result.current.isPageIndeterminate(PAGE1)).toBe(false);
  });

  it("別ページの選択だけでは、このページは indeterminate にならない", () => {
    const { result } = setup();
    act(() => result.current.toggle(PAGE2[0]));
    expect(result.current.isPageIndeterminate(PAGE1)).toBe(false);
    expect(result.current.isPageAllSelected(PAGE1)).toBe(false);
  });

  it("clear で全件解除する", () => {
    const { result } = setup();
    act(() => result.current.toggle(PAGE1[0]));
    act(() => result.current.toggle(PAGE2[0]));
    act(() => result.current.clear());
    expect(result.current.count).toBe(0);
    expect(result.current.selectedRows).toEqual([]);
  });

  it("isSelectable が false の行は選択できず、togglePage でも選ばれない", () => {
    const { result } = setup("k1", (r) => r.status === "APPROVED");
    const draft = row("X", "DRAFT");
    act(() => result.current.toggle(draft));
    expect(result.current.count).toBe(0);

    act(() => result.current.togglePage([row("A"), draft, row("B")]));
    expect(result.current.selectedIds.sort()).toEqual(["A", "B"]);
    // 選択可能な行がすべて選択済みなら、ページ全選択の判定は真(選べない行は対象外)
    expect(result.current.isPageAllSelected([row("A"), draft, row("B")])).toBe(true);
  });

  it("選択可能な行が無いページでは togglePage を呼んでも何も起きず、全選択扱いにもならない", () => {
    const { result } = setup("k1", () => false);
    act(() => result.current.togglePage(PAGE1));
    expect(result.current.count).toBe(0);
    expect(result.current.isPageAllSelected(PAGE1)).toBe(false);
  });
});

describe("useListSelection: addRows(PERF-12 条件に合う全件の選択)", () => {
  it("選択できる行をまとめて加え、加えた件数を返す", () => {
    const { result } = setup();
    let added = 0;
    act(() => {
      added = result.current.addRows([row("A"), row("B"), row("C")]);
    });
    expect(added).toBe(3);
    expect(result.current.selectedIds.sort()).toEqual(["A", "B", "C"]);
  });

  it("isSelectable が false の行は加えない", () => {
    const { result } = setup("k1", (r) => r.status === "APPROVED");
    let added = 0;
    act(() => {
      added = result.current.addRows([row("A"), row("B", "DRAFT"), row("C")]);
    });
    expect(added).toBe(2);
    expect(result.current.isSelected("B")).toBe(false);
    expect(result.current.count).toBe(2);
  });

  it("既に選択済みの行に足しても重複せず、既存の選択は残す", () => {
    const { result } = setup();
    act(() => result.current.toggle(PAGE1[0]));
    act(() => {
      result.current.addRows([row("A"), row("D")]);
    });
    expect(result.current.selectedIds.sort()).toEqual(["A", "D"]);
  });
});

