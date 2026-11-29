// TSK-019: JournalBatchSearchForm のテスト(検索条件の変更を親へ反映・反対仕訳除外の値・条件クリア)
import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { JournalBatchSearchForm } from "./JournalBatchSearchForm";

const EMPTY = {
  sourceType: "",
  eventType: "",
  startDate: "",
  endDate: "",
  onlyOriginal: "",
};

// 変更イベント中に更新関数を現在の状態へ適用し、結果を記録する
function renderForm(filters = EMPTY) {
  const applied: (typeof EMPTY)[] = [];
  const setFilters = vi.fn((updater: (prev: typeof EMPTY) => typeof EMPTY) => {
    applied.push(updater(filters));
  });
  const onClear = vi.fn();
  render(
    <JournalBatchSearchForm
      filters={filters}
      setFilters={setFilters as unknown as React.Dispatch<React.SetStateAction<typeof EMPTY>>}
      onClear={onClear}
    />,
  );
  return { applied, onClear };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("JournalBatchSearchForm", () => {
  it("元伝票・会計事象の選択をそれぞれの条件に反映する", () => {
    const { applied } = renderForm();

    fireEvent.change(screen.getByDisplayValue("元伝票: すべて"), { target: { value: "sales_invoice" } });
    expect(applied.at(-1)?.sourceType).toBe("sales_invoice");

    fireEvent.change(screen.getByDisplayValue("会計事象: すべて"), { target: { value: "SALES" } });
    expect(applied.at(-1)?.eventType).toBe("SALES");
  });

  it("計上日の開始・終了をそれぞれ反映する", () => {
    const { applied } = renderForm();

    fireEvent.change(screen.getByPlaceholderText("計上日(開始)"), { target: { value: "2026-09-01" } });
    expect(applied.at(-1)?.startDate).toBe("2026-09-01");

    fireEvent.change(screen.getByPlaceholderText("計上日(終了)"), { target: { value: "2026-09-30" } });
    expect(applied.at(-1)?.endDate).toBe("2026-09-30");
  });

  it("反対仕訳・訂正仕訳を除くのチェックの on/off を 'true' / '' で反映する", () => {
    const { applied } = renderForm();
    const checkbox = screen.getByRole("checkbox", { name: "反対仕訳・訂正仕訳を除く" });

    fireEvent.click(checkbox);
    expect(applied.at(-1)?.onlyOriginal).toBe("true");
  });

  it("条件値が入っている状態では選択が反映されて表示される", () => {
    renderForm({ ...EMPTY, eventType: "RECEIPT", onlyOriginal: "true" });

    expect(screen.getByDisplayValue("入金")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "反対仕訳・訂正仕訳を除く" })).toBeChecked();
  });

  it("条件クリアを押すと onClear を呼ぶ", () => {
    const { onClear } = renderForm();

    fireEvent.click(screen.getByRole("button", { name: "🔄 条件クリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
