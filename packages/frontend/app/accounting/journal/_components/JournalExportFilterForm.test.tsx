// TSK-019: JournalExportFilterForm のテスト(各条件の変更を親の状態更新に反映・反対仕訳除外の値・条件クリア)
import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { JournalExportFilterForm } from "./JournalExportFilterForm";
import type { JournalExportFilters } from "../_hooks/useJournalExport";

const EMPTY: JournalExportFilters = {
  sourceType: "",
  eventType: "",
  startDate: "",
  endDate: "",
  onlyOriginal: "",
};

function renderForm(filters: JournalExportFilters = EMPTY) {
  // 更新関数(prev => next)は変更イベント中に適用する(制御された入力は後で値が戻るため)
  const applied: JournalExportFilters[] = [];
  const setFilters = vi.fn((updater: (prev: JournalExportFilters) => JournalExportFilters) => {
    applied.push(updater(filters));
  });
  const onClear = vi.fn();
  render(
    <JournalExportFilterForm
      filters={filters}
      setFilters={setFilters as unknown as React.Dispatch<React.SetStateAction<JournalExportFilters>>}
      onClear={onClear}
    />,
  );
  return { setFilters, onClear, applied };
}

// 直前の変更で適用された結果を取り出す
function appliedUpdate(harness: { applied: JournalExportFilters[] }) {
  return harness.applied[harness.applied.length - 1];
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("JournalExportFilterForm", () => {
  it("元伝票の種別を選ぶと sourceType を更新する", () => {
    const harness = renderForm();

    fireEvent.change(screen.getByDisplayValue("元伝票: すべて"), {
      target: { value: "purchase_order" },
    });

    expect(appliedUpdate(harness).sourceType).toBe("purchase_order");
  });

  it("会計事象を選ぶと eventType を更新する", () => {
    const harness = renderForm();

    fireEvent.change(screen.getByDisplayValue("会計事象: すべて"), {
      target: { value: "REFUND_TO_CUSTOMER" },
    });

    expect(appliedUpdate(harness).eventType).toBe("REFUND_TO_CUSTOMER");
  });

  it("計上日の開始・終了をそれぞれ startDate / endDate に反映する", () => {
    const harness = renderForm();

    fireEvent.change(screen.getByPlaceholderText("計上日(開始)"), { target: { value: "2026-09-01" } });
    expect(appliedUpdate(harness).startDate).toBe("2026-09-01");

    fireEvent.change(screen.getByPlaceholderText("計上日(終了)"), { target: { value: "2026-09-30" } });
    expect(appliedUpdate(harness).endDate).toBe("2026-09-30");
  });

  it("反対仕訳・訂正仕訳を除くのチェックは 'true' / '' で onlyOriginal を切り替える", () => {
    const harness = renderForm();
    const checkbox = screen.getByRole("checkbox", { name: "反対仕訳・訂正仕訳を除く" });

    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(appliedUpdate(harness).onlyOriginal).toBe("true");
  });

  it("チェックが入った状態で表示されると、チェックが付いている", () => {
    renderForm({ ...EMPTY, onlyOriginal: "true" });

    expect(screen.getByRole("checkbox", { name: "反対仕訳・訂正仕訳を除く" })).toBeChecked();
  });

  it("条件クリアを押すと onClear を呼ぶ", () => {
    const { onClear } = renderForm();

    fireEvent.click(screen.getByRole("button", { name: "🔄 条件クリア" }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
