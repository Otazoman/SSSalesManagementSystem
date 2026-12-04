import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseRecognitionFormHeader } from "./PurchaseRecognitionFormHeader";

// TSK-019: PurchaseRecognitionFormHeader のテスト(仕入フォームの見出しと「仕入計上書PDFを発行」ボタン。PDF は承認済み(APPROVED)の仕入だけ発行できる)

describe("PurchaseRecognitionFormHeader", () => {
  it("新規の時は起票の見出しを出し、PDF のボタンを出さない", () => {
    render(<PurchaseRecognitionFormHeader editingId={null} recognitionId="" status="DRAFT" onGeneratePDF={vi.fn()} />);
    expect(screen.getByText("➕ 新規仕入計上データの起票")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /仕入計上書PDFを発行/ })).not.toBeInTheDocument();
  });

  it("編集中は管理コードを見出しに出し、承認済みならPDFのボタンを押せて、押すと仕入の管理コードで発行を呼ぶ", () => {
    const onGeneratePDF = vi.fn();
    render(
      <PurchaseRecognitionFormHeader editingId="SR-1" recognitionId="SR-1" status="APPROVED" onGeneratePDF={onGeneratePDF} />,
    );
    expect(screen.getByText("📄 仕入台帳の詳細・編集 (現在の管理コード: SR-1)")).toBeInTheDocument();

    const button = screen.getByRole("button", { name: /仕入計上書PDFを発行/ });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onGeneratePDF).toHaveBeenCalledWith("SR-1");
  });

  it("承認済みでない仕入は PDF のボタンが無効で、理由を title に出す", () => {
    const onGeneratePDF = vi.fn();
    render(<PurchaseRecognitionFormHeader editingId="SR-2" recognitionId="SR-2" status="DRAFT" onGeneratePDF={onGeneratePDF} />);

    const button = screen.getByRole("button", { name: /仕入計上書PDFを発行/ });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "ステータスが承認済み・確定の場合のみPDF発行が可能です");
    fireEvent.click(button);
    expect(onGeneratePDF).not.toHaveBeenCalled();
  });
});
