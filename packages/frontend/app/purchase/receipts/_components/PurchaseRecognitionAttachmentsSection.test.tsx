import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRecognitionAttachmentsSection } from "./PurchaseRecognitionAttachmentsSection";

// TSK-019: PurchaseRecognitionAttachmentsSection のテスト(仕入の添付ファイル欄。R2 は保存済みならダウンロード、未保存ならファイル選択。外部リンクは名前と URL を入力する)

const handlers = () => ({
  onAddAttachmentRow: vi.fn(),
  onRemoveAttachmentRow: vi.fn(),
  onFileSelection: vi.fn(),
  onFileNameChange: vi.fn(),
  onExternalUrlChange: vi.fn(),
});

describe("PurchaseRecognitionAttachmentsSection", () => {
  it("R2 の追加と共有リンクの追加を、それぞれの種類で呼ぶ", () => {
    const h = handlers();
    render(<PurchaseRecognitionAttachmentsSection recognitionId="SR-1" attachments={[]} {...h} />);
    fireEvent.click(screen.getByRole("button", { name: "📂 PCからファイル選択" }));
    fireEvent.click(screen.getByRole("button", { name: "🔗 共有リンク貼付" }));
    expect(h.onAddAttachmentRow).toHaveBeenNthCalledWith(1, "R2");
    expect(h.onAddAttachmentRow).toHaveBeenNthCalledWith(2, "GOOGLE_DRIVE");
  });

  it("保存済みの R2 添付はダウンロードのリンクを出し、ファイル選択は出さない", () => {
    render(
      <PurchaseRecognitionAttachmentsSection
        recognitionId="SR-1"
        attachments={[{ id: "A-1", fileName: "scan.pdf", storageType: "R2", attachmentR2Path: "r2/scan.pdf" }] as never}
        {...handlers()}
      />,
    );
    expect(screen.getByRole("link", { name: "📥 ダウンロード / 表示" })).toHaveAttribute(
      "href",
      "/api/purchase-recognitions/download/SR-1/A-1",
    );
    expect(document.querySelector('input[type="file"]')).not.toBeInTheDocument();
  });

  it("未保存の R2 添付はファイル選択を出し、選んだファイルを行の番号つきで渡す", () => {
    const h = handlers();
    render(
      <PurchaseRecognitionAttachmentsSection
        recognitionId="SR-1"
        attachments={[{ id: "", fileName: "", storageType: "R2", attachmentR2Path: null }] as never}
        {...h}
      />,
    );
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeRequired();
    const file = new File(["x"], "new.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(h.onFileSelection).toHaveBeenCalledWith(0, expect.anything());
  });

  it("外部リンクは表示名と URL を入力でき、URL が http なら開くリンクを出す", () => {
    const h = handlers();
    render(
      <PurchaseRecognitionAttachmentsSection
        recognitionId="SR-1"
        attachments={[{ id: "A-2", fileName: "見積", storageType: "GOOGLE_DRIVE", externalUrl: "https://drive.example/x" }] as never}
        {...h}
      />,
    );
    expect(screen.getByRole("link", { name: "🔗 開く" })).toHaveAttribute("href", "https://drive.example/x");

    fireEvent.change(screen.getByDisplayValue("見積"), { target: { value: "見積書" } });
    expect(h.onFileNameChange).toHaveBeenCalledWith(0, "見積書");

    fireEvent.change(screen.getByDisplayValue("https://drive.example/x"), { target: { value: "https://drive.example/y" } });
    expect(h.onExternalUrlChange).toHaveBeenCalledWith(0, "https://drive.example/y");
  });

  it("削除を押すと、行の番号と表示名を渡す", () => {
    const h = handlers();
    render(
      <PurchaseRecognitionAttachmentsSection
        recognitionId="SR-1"
        attachments={[{ id: "A-2", fileName: "見積", storageType: "GOOGLE_DRIVE", externalUrl: "" }] as never}
        {...h}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "✕ 削除" }));
    expect(h.onRemoveAttachmentRow).toHaveBeenCalledWith(0, "見積");
  });
});
