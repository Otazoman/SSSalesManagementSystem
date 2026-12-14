import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PurchaseOrderFormHeader } from "./PurchaseOrderFormHeader";

// TSK-019: PurchaseOrderFormHeader のテスト(発注フォームの見出し・ステータス表示・「メール送信」「PDF発行」ボタン)
// どちらも承認済み(確定)の発注だけ押せ、メール送信は更新の権限も必要。

describe("PurchaseOrderFormHeader", () => {
  it("新規の時は起票の見出しだけで、メールとPDFのボタンは出さない", () => {
    render(<PurchaseOrderFormHeader editingId={null} editingStatus={null} isSubmitting={false} onGeneratePdf={vi.fn()} onOpenMailModal={vi.fn()} />);
    expect(screen.getByText("➕ 新規発注の起票")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "📧 発注書をメール送信" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "📄 発注書PDFを発行" })).not.toBeInTheDocument();
  });

  it("承認済みの発注は両方のボタンを押せ、押すと発注の管理番号でメール・PDFを呼ぶ", () => {
    const onOpenMailModal = vi.fn();
    const onGeneratePdf = vi.fn();
    render(
      <PurchaseOrderFormHeader
        editingId="PO-1"
        editingStatus="APPROVED"
        isSubmitting={false}
        onGeneratePdf={onGeneratePdf}
        onOpenMailModal={onOpenMailModal}
        approvalEnabled
      />,
    );
    expect(screen.getByText("🛒 発注の詳細・編集 (管理番号: PO-1)")).toBeInTheDocument();
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();

    const mail = screen.getByRole("button", { name: "📧 発注書をメール送信" });
    const pdf = screen.getByRole("button", { name: "📄 発注書PDFを発行" });
    expect(mail).toBeEnabled();
    expect(pdf).toBeEnabled();
    fireEvent.click(mail);
    fireEvent.click(pdf);
    expect(onOpenMailModal).toHaveBeenCalledWith("PO-1");
    expect(onGeneratePdf).toHaveBeenCalledTimes(1);
  });

  it("承認機能が無効なら、承認済みを「確定」と表示する", () => {
    render(
      <PurchaseOrderFormHeader editingId="PO-1" editingStatus="APPROVED" isSubmitting={false} onGeneratePdf={vi.fn()} onOpenMailModal={vi.fn()} approvalEnabled={false} />,
    );
    expect(screen.getByText("🟢 確定")).toBeInTheDocument();
  });

  it("承認済みでない発注は両方とも押せず、メール送信は理由を title に出す", () => {
    render(<PurchaseOrderFormHeader editingId="PO-1" editingStatus="DRAFT" isSubmitting={false} onGeneratePdf={vi.fn()} onOpenMailModal={vi.fn()} />);
    const mail = screen.getByRole("button", { name: "📧 発注書をメール送信" });
    expect(mail).toBeDisabled();
    expect(mail).toHaveAttribute("title", "ステータスが承認済み・確定の場合のみメール送信が可能です");
    expect(screen.getByRole("button", { name: "📄 発注書PDFを発行" })).toBeDisabled();
  });

  it("更新の権限が無いと、承認済みでもメール送信は押せない(PDFは押せる)", () => {
    render(
      <PurchaseOrderFormHeader editingId="PO-1" editingStatus="APPROVED" isSubmitting={false} onGeneratePdf={vi.fn()} onOpenMailModal={vi.fn()} canSendMail={false} />,
    );
    const mail = screen.getByRole("button", { name: "📧 発注書をメール送信" });
    expect(mail).toBeDisabled();
    expect(mail).toHaveAttribute("title", "発注を変更する権限が無いため、メール送信はできません");
    expect(screen.getByRole("button", { name: "📄 発注書PDFを発行" })).toBeEnabled();
  });

  it("送信中は、メール送信もPDF発行も押せない", () => {
    render(<PurchaseOrderFormHeader editingId="PO-1" editingStatus="APPROVED" isSubmitting onGeneratePdf={vi.fn()} onOpenMailModal={vi.fn()} />);
    expect(screen.getByRole("button", { name: "📧 発注書をメール送信" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "📄 発注書PDFを発行" })).toBeDisabled();
  });
});

// BUG-158: 承認待ちの変更申請がある発注は、状態のバッジの横に「変更申請中」を出す(承認機能が無効の時は出さない)
describe("PurchaseOrderFormHeader: 変更申請中の印(BUG-158)", () => {
  it("承認待ちの変更申請がある発注は、承認済みの横に変更申請中を出す", () => {
    render(
      <PurchaseOrderFormHeader
        editingId="PO-1"
        editingStatus="APPROVED"
        hasPendingUpdateRequest
        isSubmitting={false}
        onGeneratePdf={vi.fn()}
        onOpenMailModal={vi.fn()}
        approvalEnabled
      />,
    );
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();
    expect(screen.getByText("🟡 変更申請中")).toBeInTheDocument();
  });

  it("承認機能が無効の時は、変更申請があっても出さない", () => {
    render(
      <PurchaseOrderFormHeader
        editingId="PO-1"
        editingStatus="APPROVED"
        hasPendingUpdateRequest
        isSubmitting={false}
        onGeneratePdf={vi.fn()}
        onOpenMailModal={vi.fn()}
        approvalEnabled={false}
      />,
    );
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });
});
