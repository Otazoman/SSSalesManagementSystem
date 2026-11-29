import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SalesInvoiceAttachmentsSection } from "./SalesInvoiceAttachmentsSection";

// TSK-019: SalesInvoiceAttachmentsSection のテスト(保存済みのファイルの取得リンクが売上の ID で作られる・追加の種別)

describe("SalesInvoiceAttachmentsSection", () => {
  it("保存済みのファイルのダウンロードリンクは、売上の ID を含む", () => {
    render(
      <SalesInvoiceAttachmentsSection
        invoiceId="SI-5"
        attachments={[{ id: "A-9", fileName: "請求根拠.pdf", storageType: "R2", attachmentR2Path: "p/9", fileType: "PDF" } as never]}
        onAddAttachmentRow={vi.fn()}
        onRemoveAttachmentRow={vi.fn()}
        onFileSelection={vi.fn()}
        onFileNameChange={vi.fn()}
        onExternalUrlChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("link", { name: /ダウンロード/ })).toHaveAttribute("href", "/api/sales-invoices/download/SI-5/A-9");
  });

  it("PCからファイル選択を押すと、R2 の行の追加を呼ぶ", () => {
    const onAddAttachmentRow = vi.fn();
    render(
      <SalesInvoiceAttachmentsSection
        invoiceId="SI-5"
        attachments={[]}
        onAddAttachmentRow={onAddAttachmentRow}
        onRemoveAttachmentRow={vi.fn()}
        onFileSelection={vi.fn()}
        onFileNameChange={vi.fn()}
        onExternalUrlChange={vi.fn()}
      />,
    );
    screen.getByRole("button", { name: "📂 PCからファイル選択" }).click();
    expect(onAddAttachmentRow).toHaveBeenCalledWith("R2");
  });
});
