import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SelectionBar, PageSelectCheckbox } from "./SelectionBar";

describe("SelectionBar", () => {
  it("件数が0件のときは何も描画しない", () => {
    const { container } = render(<SelectionBar count={0} onClear={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("件数が1件以上のときは「N件選択中」と「選択を解除」を表示する", () => {
    render(<SelectionBar count={12} onClear={vi.fn()} />);
    expect(screen.getByText("12件選択中")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "選択を解除" });
    expect(button).toHaveClass("bg-white", "text-slate-800");
  });

  it("「選択を解除」を押すと onClear を呼ぶ", async () => {
    const onClear = vi.fn();
    render(<SelectionBar count={2} onClear={onClear} />);
    await userEvent.click(screen.getByRole("button", { name: "選択を解除" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe("PageSelectCheckbox", () => {
  it("aria-label と title は「このページを全選択」", () => {
    render(<PageSelectCheckbox checked={false} indeterminate={false} onChange={vi.fn()} />);
    const box = screen.getByRole("checkbox", { name: "このページを全選択" });
    expect(box).toHaveAttribute("title", "このページを全選択");
  });

  it("一部だけ選択中なら indeterminate になり、全選択中なら checked になる", () => {
    const { rerender } = render(
      <PageSelectCheckbox checked={false} indeterminate onChange={vi.fn()} />,
    );
    const box = screen.getByRole("checkbox", { name: "このページを全選択" }) as HTMLInputElement;
    expect(box.indeterminate).toBe(true);
    expect(box.checked).toBe(false);

    rerender(<PageSelectCheckbox checked indeterminate={false} onChange={vi.fn()} />);
    expect(box.indeterminate).toBe(false);
    expect(box.checked).toBe(true);
  });

  it("クリックで onChange を呼ぶ", async () => {
    const onChange = vi.fn();
    render(<PageSelectCheckbox checked={false} indeterminate={false} onChange={onChange} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "このページを全選択" }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("SelectionBar: 条件に合う全件を選択(PERF-12)", () => {
  it("selectAll を渡すと件数が0件でもボタンを出し、押すと onSelectAll を呼ぶ", async () => {
    const onSelectAll = vi.fn();
    render(<SelectionBar count={0} onClear={vi.fn()} selectAll={{ onSelectAll, loading: false }} />);
    expect(screen.queryByRole("button", { name: "選択を解除" })).toBeNull();
    const button = screen.getByRole("button", { name: "条件に合う全件を選択" });
    expect(button).toHaveClass("bg-white", "text-slate-800");
    await userEvent.click(button);
    expect(onSelectAll).toHaveBeenCalledTimes(1);
  });

  it("読み込み中は「読み込み中…」を出し、押せない", () => {
    render(<SelectionBar count={1} onClear={vi.fn()} selectAll={{ onSelectAll: vi.fn(), loading: true }} />);
    const button = screen.getByRole("button", { name: "読み込み中…" });
    expect(button).toBeDisabled();
  });

  it("notice は情報を text-slate-700、エラーを text-red-700 で出す", () => {
    const { rerender } = render(
      <SelectionBar
        count={2}
        onClear={vi.fn()}
        selectAll={{ onSelectAll: vi.fn(), loading: false, notice: { tone: "info", text: "条件に合う 2 件を選びました" } }}
      />,
    );
    expect(screen.getByText("条件に合う 2 件を選びました")).toHaveClass("text-slate-700");

    rerender(
      <SelectionBar
        count={2}
        onClear={vi.fn()}
        selectAll={{ onSelectAll: vi.fn(), loading: false, notice: { tone: "error", text: "件数が多すぎます" } }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveClass("text-red-700");
  });
});

