import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRequisitionAttachmentsSection } from "./PurchaseRequisitionAttachmentsSection";

// TSK-019: PurchaseRequisitionAttachmentsSection のテスト(購買申請の参考添付欄。ロック中は追加・編集・削除を押せず、保存済みの R2 添付はダウンロードできる)

const handlers = () => ({
  onAddAttachmentRow: vi.fn(),
  onRemoveAttachmentRow: vi.fn(),
  onFileSelection: vi.fn(),
  onFileNameChange: vi.fn(),
  onExternalUrlChange: vi.fn(),
});

describe("PurchaseRequisitionAttachmentsSection", () => {
  it("ロックされていなければ、追加の2つのボタンで種類を指定して追加を呼ぶ", () => {
    const h = handlers();
    render(<PurchaseRequisitionAttachmentsSection requisitionId="PR-1" attachments={[]} isLocked={false} {...h} />);
    expect(screen.getByText("📎 参考添付ファイルの管理")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "📂 PCからファイル選択" }));
    fireEvent.click(screen.getByRole("button", { name: "🔗 共有リンク貼付" }));
    expect(h.onAddAttachmentRow).toHaveBeenNthCalledWith(1, "R2");
    expect(h.onAddAttachmentRow).toHaveBeenNthCalledWith(2, "GOOGLE_DRIVE");
  });

  it("ロック中は追加・外部URL・削除の操作をすべて無効にする", () => {
    render(
      <PurchaseRequisitionAttachmentsSection
        requisitionId="PR-1"
        attachments={[{ id: "A-2", fileName: "見積", storageType: "GOOGLE_DRIVE", externalUrl: "https://x.example" }] as never}
        isLocked
        {...handlers()}
      />,
    );
    expect(screen.getByRole("button", { name: "📂 PCからファイル選択" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "🔗 共有リンク貼付" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "✕ 削除" })).toBeDisabled();
    expect(screen.getByDisplayValue("見積")).toBeDisabled();
    expect(screen.getByDisplayValue("https://x.example")).toBeDisabled();
  });

  it("保存済みの R2 添付は、購買申請のダウンロード先へのリンクを出す", () => {
    render(
      <PurchaseRequisitionAttachmentsSection
        requisitionId="PR-1"
        attachments={[{ id: "A-1", fileName: "spec.pdf", storageType: "R2", attachmentR2Path: "r2/spec.pdf" }] as never}
        isLocked={false}
        {...handlers()}
      />,
    );
    expect(screen.getByRole("link", { name: "📥 ダウンロード / 表示" })).toHaveAttribute(
      "href",
      "/api/purchase-requisitions/download/PR-1/A-1",
    );
  });

  it("外部リンクの表示名を変えると、その行の番号つきで変更を呼ぶ", () => {
    const h = handlers();
    render(
      <PurchaseRequisitionAttachmentsSection
        requisitionId="PR-1"
        attachments={[{ id: "A-2", fileName: "見積", storageType: "GOOGLE_DRIVE", externalUrl: "" }] as never}
        isLocked={false}
        {...h}
      />,
    );
    fireEvent.change(screen.getByDisplayValue("見積"), { target: { value: "見積2" } });
    expect(h.onFileNameChange).toHaveBeenCalledWith(0, "見積2");
  });
});
