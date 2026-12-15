import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Pagination } from "./Pagination";

describe("Pagination", () => {
  // PERF-12: 会社設定によるON/OFFは廃止。ページ送りは常に描画する(OFFで何も描画しない動きは無くなった)
  it("件数が0件でも、ページ送りと件数表示を描画する", () => {
    render(
      <Pagination
        page={1}
        totalPages={1}
        total={0}
        limit={50}
        onPageChange={vi.fn()}
        onLimitChange={vi.fn()}
      />,
    );
    expect(screen.getByText("1 / 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "次へ" })).toBeInTheDocument();
  });

  it("件数表示・ページ番号を表示する", () => {
    render(
      <Pagination
        page={2}
        totalPages={3}
        total={120}
        limit={50}
        onPageChange={vi.fn()}
        onLimitChange={vi.fn()}
      />,
    );
    expect(screen.getByText("120", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
  });

  it("1ページ目では「前へ」が無効、最終ページでは「次へ」が無効になる", () => {
    render(
      <Pagination
        page={1}
        totalPages={1}
        total={10}
        limit={50}
        onPageChange={vi.fn()}
        onLimitChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "前へ" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
  });

  it("「次へ」クリックでonPageChange(page+1)を呼ぶ", async () => {
    const onPageChange = vi.fn();
    render(
      <Pagination
        page={1}
        totalPages={2}
        total={100}
        limit={50}
        onPageChange={onPageChange}
        onLimitChange={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it("件数セレクト変更でonLimitChangeを数値で呼ぶ", async () => {
    const onLimitChange = vi.fn();
    render(
      <Pagination
        page={1}
        totalPages={1}
        total={10}
        limit={50}
        onPageChange={vi.fn()}
        onLimitChange={onLimitChange}
      />,
    );
    await userEvent.selectOptions(screen.getByRole("combobox"), "100");
    expect(onLimitChange).toHaveBeenCalledWith(100);
  });
});
