import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MasterLoadErrorNotice } from "./MasterLoadErrorNotice";

describe("MasterLoadErrorNotice", () => {
  it("失敗が無い時は何も描画しない", () => {
    const { container } = render(<MasterLoadErrorNotice failures={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("failures が未指定の時も何も描画しない", () => {
    const { container } = render(<MasterLoadErrorNotice />);
    expect(container).toBeEmptyDOMElement();
  });

  it("失敗したマスタの名前を role=alert で示し、再読み込みを案内する", () => {
    render(
      <MasterLoadErrorNotice
        failures={[
          { label: "取引先マスタ", retry: vi.fn() },
          { label: "品目マスタ", retry: vi.fn() },
        ]}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("次のマスタを読み込めませんでした: 取引先マスタ、品目マスタ。");
    expect(alert).toHaveTextContent("選択肢が表示されない場合は「再読み込み」を押してください。");
  });

  it("再読み込みを押すと、失敗したマスタそれぞれの retry を呼ぶ", () => {
    const retryA = vi.fn();
    const retryB = vi.fn();
    render(
      <MasterLoadErrorNotice
        failures={[
          { label: "取引先マスタ", retry: retryA },
          { label: "品目マスタ", retry: retryB },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(retryA).toHaveBeenCalledTimes(1);
    expect(retryB).toHaveBeenCalledTimes(1);
  });

  it("再読み込みの関数が失敗しても、例外は画面に出さない", async () => {
    const retry = vi.fn(() => Promise.reject(new Error("network")));
    render(<MasterLoadErrorNotice failures={[{ label: "取引先マスタ", retry }]} />);
    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));
    await Promise.resolve();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});
