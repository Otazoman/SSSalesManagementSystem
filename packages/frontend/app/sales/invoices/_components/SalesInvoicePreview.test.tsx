import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SalesInvoicePreview } from "./SalesInvoicePreview";
import type { SalesInvoiceItem, SalesInvoiceRecord } from "../_types";
// テストでは一部の項目だけを書くため、部分的な形で受けてから売上の型にする
type InvoiceFixture = Partial<Omit<SalesInvoiceRecord, "items">> & { items?: Partial<SalesInvoiceItem>[] };
function asInvoice(q: InvoiceFixture): SalesInvoiceRecord {
  return q as SalesInvoiceRecord;
}


// TSK-019: SalesInvoicePreview のテスト(確認用の表示・明細の金額の計算・未入力の時の代わりの表示・閉じる)

describe("SalesInvoicePreview", () => {
  it("売上が無い時は何も出さない", () => {
    const { container } = render(<SalesInvoicePreview previewInvoice={null} onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("明細ごとに数量×単価の金額を出し、合計金額(税込)を出す", () => {
    render(
      <SalesInvoicePreview
        previewInvoice={asInvoice({
          id: "SI-1",
          title: "売上A",
          companyName: "得意先株式会社",
          totalAmount: 5500,
          items: [
            { itemName: "品目A", quantity: 5, unitPrice: 1000 },
            { itemName: "", quantity: 1, unitPrice: 500 },
          ],
        })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("売上A")).toBeInTheDocument();
    expect(screen.getByText("得意先株式会社")).toBeInTheDocument();
    expect(screen.getByText("¥5,000")).toBeInTheDocument();
    expect(screen.getByText("品目項目")).toBeInTheDocument();
    expect(screen.getByText("¥5,500")).toBeInTheDocument();
  });

  it("件名と宛先が無い時は、代わりの表示を出す", () => {
    render(<SalesInvoicePreview previewInvoice={asInvoice({ id: "SI-1", title: "", items: [] })} onClose={vi.fn()} />);
    expect(screen.getByText("(無題の売上)")).toBeInTheDocument();
    expect(screen.getByText("未設定")).toBeInTheDocument();
  });

  it("閉じるを押すと、閉じる操作を呼ぶ", () => {
    const onClose = vi.fn();
    render(<SalesInvoicePreview previewInvoice={asInvoice({ id: "SI-1", items: [] })} onClose={onClose} />);
    const closeButtons = screen.getAllByRole("button", { name: "閉じる" });
    fireEvent.click(closeButtons.find((b) => b.textContent === "閉じる")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
