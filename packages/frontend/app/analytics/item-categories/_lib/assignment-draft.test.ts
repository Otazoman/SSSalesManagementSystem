import { describe, it, expect } from "vitest";
import { addToDraft, draftFrom, isDraftChanged, removeFromDraft } from "./assignment-draft";

const A = { id: "ITEM-A", name: "品目A" };
const B = { id: "ITEM-B", name: "部品B" };
const C = { id: "ITEM-C", name: "製品C" };

describe("分類の品目の編集中の一覧", () => {
  it("同じ品目は1件にまとめる", () => {
    expect(draftFrom([A, B, A])).toEqual([A, B]);
  });

  it("追加は既に入っていれば変えず、外すと一覧から消える", () => {
    const draft = addToDraft([A], B);
    expect(draft).toEqual([A, B]);
    expect(addToDraft(draft, A)).toBe(draft);
    expect(removeFromDraft(draft, "ITEM-A")).toEqual([B]);
  });

  it("保存済みと同じ(順番が違うだけ)なら変更なし。増減があれば変更あり", () => {
    expect(isDraftChanged([A, B], [B, A])).toBe(false);
    expect(isDraftChanged([A], [A, B])).toBe(true);
    expect(isDraftChanged([A, B], [A])).toBe(true);
    expect(isDraftChanged([A], [C])).toBe(true);
  });
});
