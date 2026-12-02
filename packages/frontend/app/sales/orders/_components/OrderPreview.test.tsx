import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OrderPreview } from "./OrderPreview";
import type { OrderItem, OrderRecord } from "../_types";
// テストでは一部の項目だけを書くため、部分的な形で受けてから受注の型にする
type OrderFixture = Partial<Omit<OrderRecord, "items">> & { items?: Partial<OrderItem>[] };
function asOrder(q: OrderFixture): OrderRecord {
  return q as OrderRecord;
}


// TSK-019: OrderPreview のテスト(確認用の表示・明細の金額の計算・元の見積の表示の出し分け・閉じる)

describe("OrderPreview", () => {
  it("受注が無い時は何も出さない", () => {
    const { container } = render(<OrderPreview previewOrder={null} onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("明細ごとに数量×単価の金額を出し、合計金額(税込)を出す", () => {
    render(
      <OrderPreview
        previewOrder={asOrder({
          id: "SO-1",
          title: "受注A",
          companyName: "得意先株式会社",
          totalAmount: 2600,
          items: [{ itemName: "品目A", quantity: 3, unitPrice: 800 }],
        })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("受注A")).toBeInTheDocument();
    expect(screen.getByText("得意先株式会社")).toBeInTheDocument();
    expect(screen.getByText("¥2,400")).toBeInTheDocument();
    expect(screen.getByText("¥2,600")).toBeInTheDocument();
  });

  it("元の見積が無い受注では、対象見積の欄を出さない", () => {
    render(<OrderPreview previewOrder={asOrder({ id: "SO-1", items: [] })} onClose={vi.fn()} />);
    expect(screen.queryByText("対象見積")).not.toBeInTheDocument();
  });

  it("元の見積がある受注では、対象見積の番号と見積書PDFのプレビューの口を出す", () => {
    render(<OrderPreview previewOrder={asOrder({ id: "SO-1", sourceQuoteId: "QT-1-1", items: [] })} onClose={vi.fn()} />);
    expect(screen.getByText("対象見積")).toBeInTheDocument();
    expect(screen.getByText("QT-1-1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /対象見積\[QT-1-1\]の見積書PDFをプレビュー/ })).toBeInTheDocument();
  });

  it("閉じるを押すと、閉じる操作を呼ぶ", () => {
    const onClose = vi.fn();
    render(<OrderPreview previewOrder={asOrder({ id: "SO-1", items: [] })} onClose={onClose} />);
    const closeButtons = screen.getAllByRole("button", { name: "閉じる" });
    fireEvent.click(closeButtons.find((b) => b.textContent === "閉じる")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
