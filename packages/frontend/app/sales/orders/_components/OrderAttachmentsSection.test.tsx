import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OrderAttachmentsSection } from "./OrderAttachmentsSection";

// TSK-019: OrderAttachmentsSection のテスト(添付の追加の種別・保存済みファイルの取得リンク・外部リンクの入力と削除)

function renderSection(attachments: Record<string, unknown>[] = []) {
  const handlers = {
    onAddAttachmentRow: vi.fn(),
    onRemoveAttachmentRow: vi.fn(),
    onFileSelection: vi.fn(),
    onFileNameChange: vi.fn(),
    onExternalUrlChange: vi.fn(),
  };
  render(
    <OrderAttachmentsSection
      orderId="SO-1"
      attachments={attachments as never}
      {...handlers}
    />,
  );
  return handlers;
}

describe("OrderAttachmentsSection: 添付の追加", () => {
  it("PCからの選択と共有リンクの貼付で、それぞれの種別の行を追加する", () => {
    const handlers = renderSection();
    fireEvent.click(screen.getByRole("button", { name: "📂 PCからファイル選択" }));
    expect(handlers.onAddAttachmentRow).toHaveBeenLastCalledWith("R2");
    fireEvent.click(screen.getByRole("button", { name: "🔗 共有リンク貼付" }));
    expect(handlers.onAddAttachmentRow).toHaveBeenLastCalledWith("GOOGLE_DRIVE");
  });
});

describe("OrderAttachmentsSection: 保存済みのファイル", () => {
  it("保存済みのファイルは、ダウンロードのリンクを出す", () => {
    renderSection([{ id: "A-1", fileName: "注文書.pdf", storageType: "R2", attachmentR2Path: "p/1", fileType: "PDF" }]);
    expect(screen.getByText("注文書.pdf")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ダウンロード/ })).toHaveAttribute("href", "/api/sales-orders/download/SO-1/A-1");
  });

  it("まだ保存されていないPCのファイルは、ファイルの選択を出す", () => {
    const handlers = renderSection([{ fileName: "", storageType: "R2", attachmentR2Path: null }]);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input).toBeRequired();
    fireEvent.change(input, { target: { files: [new File(["x"], "a.pdf")] } });
    expect(handlers.onFileSelection).toHaveBeenCalledWith(0, expect.anything());
  });
});

describe("OrderAttachmentsSection: 外部リンク", () => {
  it("共有リンクの行は、表示名とURLを入力でき、URLが http の時だけ開くリンクを出す", () => {
    const handlers = renderSection([{ fileName: "資料", storageType: "GOOGLE_DRIVE", externalUrl: "https://example.com/a" }]);
    fireEvent.change(screen.getByDisplayValue("資料"), { target: { value: "資料2" } });
    expect(handlers.onFileNameChange).toHaveBeenCalledWith(0, "資料2");
    expect(screen.getByRole("link", { name: /開く/ })).toHaveAttribute("href", "https://example.com/a");
  });

  it("URL が http で始まらない時は、開くリンクを出さない", () => {
    renderSection([{ fileName: "資料", storageType: "GOOGLE_DRIVE", externalUrl: "example.com" }]);
    expect(screen.queryByRole("link", { name: /開く/ })).not.toBeInTheDocument();
  });

  it("URL の入力を変えると、URL の変更を呼ぶ", () => {
    const handlers = renderSection([{ fileName: "資料", storageType: "GOOGLE_DRIVE", externalUrl: "" }]);
    fireEvent.change(screen.getByPlaceholderText("https://..."), { target: { value: "https://x.test" } });
    expect(handlers.onExternalUrlChange).toHaveBeenCalledWith(0, "https://x.test");
  });
});

describe("OrderAttachmentsSection: 削除", () => {
  it("削除を押すと、その行の番号と表示名で削除を呼ぶ", () => {
    const handlers = renderSection([{ id: "A-1", fileName: "注文書.pdf", storageType: "R2", attachmentR2Path: "p/1" }]);
    fireEvent.click(screen.getByRole("button", { name: "✕ 削除" }));
    expect(handlers.onRemoveAttachmentRow).toHaveBeenCalledWith(0, "注文書.pdf");
  });
});
