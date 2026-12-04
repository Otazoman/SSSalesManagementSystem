import { describe, it, expect, vi } from "vitest";
import type { QuoteItem, QuoteRecord } from "../_types";
import { render, screen, fireEvent } from "@testing-library/react";
import { QuotePreview } from "./QuotePreview";
// テストでは一部の項目だけを書くため、部分的な形で受けてから見積の型にする
type QuoteFixture = Partial<Omit<QuoteRecord, "items">> & { items?: Partial<QuoteItem>[] };
function asQuote(q: QuoteFixture): QuoteRecord {
  return q as QuoteRecord;
}


// TSK-019: QuotePreview のテスト(確認用の表示・明細の金額の計算・未入力の時の代わりの表示・閉じる)

describe("QuotePreview", () => {
  it("見積が無い時は何も出さない", () => {
    const { container } = render(<QuotePreview previewQuote={null} onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("明細ごとに数量×単価の金額を出し、合計金額(税込)を出す", () => {
    render(
      <QuotePreview
        previewQuote={asQuote({
          id: "QT-1-1",
          title: "見積A",
          companyName: "得意先株式会社",
          totalAmount: 3300,
          items: [
            { itemName: "品目A", quantity: 2, unitPrice: 1000 },
            { itemName: "", quantity: 1, unitPrice: 1300 },
          ],
        })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("見積A")).toBeInTheDocument();
    expect(screen.getByText("得意先株式会社")).toBeInTheDocument();
    expect(screen.getByText("¥2,000")).toBeInTheDocument();
    expect(screen.getByText("品目項目")).toBeInTheDocument();
    expect(screen.getByText("¥1,300")).toBeInTheDocument();
    expect(screen.getByText("¥3,300")).toBeInTheDocument();
  });

  it("件名と宛先が無い時は、代わりの表示を出す", () => {
    render(<QuotePreview previewQuote={asQuote({ id: "QT-1-1", title: "", items: [] })} onClose={vi.fn()} />);
    expect(screen.getByText("(無題の見積)")).toBeInTheDocument();
    expect(screen.getByText("未設定")).toBeInTheDocument();
  });

  it("閉じるを押すと、閉じる操作を呼ぶ", () => {
    const onClose = vi.fn();
    render(<QuotePreview previewQuote={asQuote({ id: "QT-1-1", items: [] })} onClose={onClose} />);
    // 右上の✕と下部の閉じるボタンの2つがあるため、下部の文言のボタンを押す
    const closeButtons = screen.getAllByRole("button", { name: "閉じる" });
    fireEvent.click(closeButtons.find((b) => b.textContent === "閉じる")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
