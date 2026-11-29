import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseOrderAttachmentsSection } from "./PurchaseOrderAttachmentsSection";

// TSK-019: PurchaseOrderAttachmentsSection のテスト(発注の添付欄。ロック中は追加・ファイル選択・外部URL・削除を押せず、保存済みの R2 添付はダウンロードできる)

const handlers = () => ({
  onAddAttachmentRow: vi.fn(),
  onRemoveAttachmentRow: vi.fn(),
  onFileSelection: vi.fn(),
  onFileNameChange: vi.fn(),
  onExternalUrlChange: vi.fn(),
});

describe("PurchaseOrderAttachmentsSection", () => {
  it("追加の2つのボタンで、R2 と外部リンクの種類を指定して追加を呼ぶ", () => {
    const h = handlers();
    render(<PurchaseOrderAttachmentsSection orderId="PO-1" attachments={[]} isLocked={false} {...h} />);
    fireEvent.click(screen.getByRole("button", { name: "📂 PCからファイル選択" }));
    fireEvent.click(screen.getByRole("button", { name: "🔗 共有リンク貼付" }));
    expect(h.onAddAttachmentRow).toHaveBeenNthCalledWith(1, "R2");
    expect(h.onAddAttachmentRow).toHaveBeenNthCalledWith(2, "GOOGLE_DRIVE");
  });

  it("ロック中は、追加・ファイル選択・外部URL・削除をすべて押せない", () => {
    render(
      <PurchaseOrderAttachmentsSection
        orderId="PO-1"
        attachments={[
          { id: "A-1", fileName: "", storageType: "R2", attachmentR2Path: null },
          { id: "A-2", fileName: "見積", storageType: "GOOGLE_DRIVE", externalUrl: "https://x.example" },
        ] as never}
        isLocked
        {...handlers()}
      />,
    );
    expect(screen.getByRole("button", { name: "📂 PCからファイル選択" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "🔗 共有リンク貼付" })).toBeDisabled();
    expect(document.querySelector('input[type="file"]')).toBeDisabled();
    expect(screen.getByDisplayValue("https://x.example")).toBeDisabled();
    screen.getAllByRole("button", { name: "✕ 削除" }).forEach((b) => expect(b).toBeDisabled());
  });

  it("保存済みの R2 添付は、発注のダウンロード先へのリンクを出す", () => {
    render(
      <PurchaseOrderAttachmentsSection
        orderId="PO-1"
        attachments={[{ id: "A-1", fileName: "spec.pdf", storageType: "R2", attachmentR2Path: "r2/spec.pdf" }] as never}
        isLocked={false}
        {...handlers()}
      />,
    );
    expect(screen.getByRole("link", { name: "📥 ダウンロード / 表示" })).toHaveAttribute(
      "href",
      "/api/purchase-orders/download/PO-1/A-1",
    );
  });

  it("外部リンクの URL が http で始まる時だけ「開く」を出し、URL の変更を行番号つきで渡す", () => {
    const h = handlers();
    render(
      <PurchaseOrderAttachmentsSection
        orderId="PO-1"
        attachments={[{ id: "A-2", fileName: "見積", storageType: "GOOGLE_DRIVE", externalUrl: "ftp://no" }] as never}
        isLocked={false}
        {...h}
      />,
    );
    expect(screen.queryByRole("link", { name: "🔗 開く" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("ftp://no"), { target: { value: "https://ok.example" } });
    expect(h.onExternalUrlChange).toHaveBeenCalledWith(0, "https://ok.example");
  });

  it("削除を押すと、行の番号と表示名を渡す", () => {
    const h = handlers();
    render(
      <PurchaseOrderAttachmentsSection
        orderId="PO-1"
        attachments={[{ id: "A-2", fileName: "見積", storageType: "GOOGLE_DRIVE", externalUrl: "" }] as never}
        isLocked={false}
        {...h}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "✕ 削除" }));
    expect(h.onRemoveAttachmentRow).toHaveBeenCalledWith(0, "見積");
  });
});
