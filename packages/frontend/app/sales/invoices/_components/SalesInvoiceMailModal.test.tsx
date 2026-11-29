import { describe, it, expect, vi } from "vitest";
import type { ComponentProps } from "react";
import { render, screen } from "@testing-library/react";
import { SalesInvoiceMailModal } from "./SalesInvoiceMailModal";

// TSK-019: SalesInvoiceMailModal のテスト(売上計上書の送信モーダルの見出し・対象の売上ID・宛先の制限の受け渡し)

function renderModal(overrides: Partial<ComponentProps<typeof SalesInvoiceMailModal>> = {}) {
  render(
    <SalesInvoiceMailModal
      invoiceId="SI-3"
      documentType="SALE"
      recipientEmail=""
      setRecipientEmail={vi.fn()}
      partnerContacts={[]}
      selectedContactId=""
      onContactSelect={vi.fn()}
      onClose={vi.fn()}
      onSend={vi.fn()}
      isMailSending={false}
      {...overrides}
    />,
  );
}

describe("SalesInvoiceMailModal", () => {
  it("売上計上書の個別メール送信の見出しと、対象の売上IDを出す", () => {
    renderModal();
    expect(screen.getByText("🚀 売上計上書の個別メール送信")).toBeInTheDocument();
    expect(screen.getByText("対象売上ID")).toBeInTheDocument();
    expect(screen.getByDisplayValue("SI-3")).toBeDisabled();
  });

  it("宛先を登録済みの連絡先に限る時は、宛先を手入力できない", () => {
    renderModal({ restrictToRegisteredContacts: true });
    expect(screen.getByPlaceholderText("example@customer.com")).toHaveAttribute("readonly");
  });
});
