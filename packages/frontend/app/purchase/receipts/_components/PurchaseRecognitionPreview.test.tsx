import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRecognitionPreview } from "./PurchaseRecognitionPreview";
import type { PurchaseRecognitionItem, PurchaseRecognitionRecord } from "../_types";
// テストでは一部の項目だけを書くため、部分的な形で受けてから仕入の型にする
type RecognitionFixture = Partial<Omit<PurchaseRecognitionRecord, "items">> & { items?: Partial<PurchaseRecognitionItem>[] };
function asRecognition(q: RecognitionFixture): PurchaseRecognitionRecord {
  return q as PurchaseRecognitionRecord;
}


// TSK-019: PurchaseRecognitionPreview のテスト(仕入プレビュー(右のパネル)。未指定なら何も出さず、明細の小計・合計・閉じる操作を確かめる)

describe("PurchaseRecognitionPreview", () => {
  it("プレビューの対象が無ければ何も描画しない", () => {
    const { container } = render(<PurchaseRecognitionPreview previewRecognition={null} onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("件名・仕入先・明細(数量×単価)・税込合計を出し、件名や仕入先が空なら代わりの文言を出す", () => {
    render(
      <PurchaseRecognitionPreview
        previewRecognition={asRecognition({
          id: "SR-1",
          title: "",
          companyName: "",
          totalAmount: 1650,
          items: [
            { itemName: "部品A", quantity: 2, unitPrice: 500 },
            { itemName: "", quantity: 1, unitPrice: 650 },
          ],
        })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("(無題の仕入)")).toBeInTheDocument();
    expect(screen.getByText("未設定")).toBeInTheDocument();
    expect(screen.getByText("部品A")).toBeInTheDocument();
    expect(screen.getByText("品目項目")).toBeInTheDocument();
    expect(screen.getByText("¥1,000")).toBeInTheDocument(); // 2 × 500
    expect(screen.getByText("¥650")).toBeInTheDocument();
    expect(screen.getByText("¥1,650")).toBeInTheDocument();
    expect(screen.getByText("SR-1")).toBeInTheDocument();
  });

  it("✕ と下の閉じるボタンで onClose を呼ぶ", () => {
    const onClose = vi.fn();
    render(
      <PurchaseRecognitionPreview
        previewRecognition={asRecognition({ id: "SR-1", title: "件名", companyName: "自社", totalAmount: 0, items: [] })}
        onClose={onClose}
      />,
    );
    const closeButtons = screen.getAllByRole("button", { name: "閉じる" });
    expect(closeButtons).toHaveLength(2);
    fireEvent.click(closeButtons[0]);
    fireEvent.click(closeButtons[1]);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
