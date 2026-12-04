import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ItemCategoryGroupNote, ITEM_CATEGORY_GROUP_NOTE } from "./ItemCategoryGroupNote";
import { AnalyticsResultSection } from "./AnalyticsResultSection";

const TOTALS = { amount: 100 };
const RESULT = {
  groupBy: "itemCategory",
  from: "2026-04-01",
  to: "2026-06-30",
  compare: false,
  previousFrom: null,
  previousTo: null,
  rows: [{ key: "CAT-X", name: "分類X", amount: 100 }],
  totals: TOTALS,
};

describe("品目の分類の注意", () => {
  it("集計の単位が品目の分類の時だけ、注意の文を出す", () => {
    const { rerender } = render(<ItemCategoryGroupNote groupBy="itemCategory" />);
    expect(screen.getByRole("note")).toHaveTextContent(ITEM_CATEGORY_GROUP_NOTE);
    expect(screen.getByRole("note")).toHaveTextContent("分類ごとの合計は全体の合計と一致しないことがあります");
    expect(screen.getByRole("note")).toHaveTextContent("『未分類』にまとめます");
    expect(screen.getByRole("note")).toHaveTextContent("無効にした分類は集計に使いません");
    rerender(<ItemCategoryGroupNote groupBy="month" />);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("分析の結果の画面で、品目の分類の時は注意を出し、他の単位では出さない", () => {
    const columns = [{ key: "amount", label: "金額", value: (a: { amount: number }) => a.amount, format: (v: number) => String(v) }] as never;
    const { unmount } = render(
      <AnalyticsResultSection
        result={RESULT as never}
        groupLabel="品目の分類"
        columns={columns}
        chart={{ valueLabel: "金額", compareLabel: "前年", value: (a: { amount: number }) => a.amount, previous: () => null }}
        note="補足"
        emptyMessage="なし"
      />,
    );
    expect(screen.getByRole("note")).toBeInTheDocument();
    unmount();
    render(
      <AnalyticsResultSection
        result={{ ...RESULT, groupBy: "partner" } as never}
        groupLabel="取引先別"
        columns={columns}
        chart={{ valueLabel: "金額", compareLabel: "前年", value: (a: { amount: number }) => a.amount, previous: () => null }}
        note="補足"
        emptyMessage="なし"
      />,
    );
    expect(screen.queryByRole("note")).toBeNull();
  });
});
