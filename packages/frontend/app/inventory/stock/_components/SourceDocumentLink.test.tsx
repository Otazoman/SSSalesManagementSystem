import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SourceDocumentLink } from "./SourceDocumentLink";

// TSK-019: SourceDocumentLink のテスト(番号が無い時は何も出さない・発注/受注の遷移先と別タブ属性・クリックの伝播止め)
describe("SourceDocumentLink", () => {
  it("番号が無い(null/undefined/空)時は何も描画しない", () => {
    const { container, rerender } = render(<SourceDocumentLink kind="purchase_order" id={null} />);
    expect(container.innerHTML).toBe("");
    rerender(<SourceDocumentLink kind="sales_order" id={undefined} />);
    expect(container.innerHTML).toBe("");
    rerender(<SourceDocumentLink kind="sales_order" id="" />);
    expect(container.innerHTML).toBe("");
  });

  it("発注番号は /purchase/orders の編集入口へ、別タブで開くリンクになる", () => {
    render(<SourceDocumentLink kind="purchase_order" id="PO-2026-0003" />);
    const link = screen.getByRole("link", { name: "🔗 PO-2026-0003" });
    expect(link.getAttribute("href")).toBe("/purchase/orders?editId=PO-2026-0003");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("title")).toBe("元の発注を別タブで開く");
  });

  it("受注番号は /sales/orders の編集入口へ、IDをURLエンコードして開く", () => {
    render(<SourceDocumentLink kind="sales_order" id="SO 2026/01" />);
    const link = screen.getByRole("link", { name: "🔗 SO 2026/01" });
    expect(link.getAttribute("href")).toBe("/sales/orders?editId=SO%202026%2F01");
    expect(link.getAttribute("title")).toBe("元の受注を別タブで開く");
  });

  it("クリックは親要素へ伝播しない(行クリックの展開を発火させない)", () => {
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <SourceDocumentLink kind="sales_order" id="SO-1" />
      </div>,
    );
    fireEvent.click(screen.getByRole("link", { name: "🔗 SO-1" }));
    expect(onParentClick).not.toHaveBeenCalled();
  });
});
