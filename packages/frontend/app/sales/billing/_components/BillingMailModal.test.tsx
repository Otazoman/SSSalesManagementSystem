import { describe, it, expect, vi } from "vitest";
import type { ComponentProps } from "react";
import { render, screen } from "@testing-library/react";
import { BillingMailModal } from "./BillingMailModal";

// TSK-019: BillingMailModal のテスト(請求書の送信モーダルの見出し・対象の請求ID・宛先の制限の受け渡し)

function renderModal(overrides: Partial<ComponentProps<typeof BillingMailModal>> = {}) {
  render(
    <BillingMailModal
      billingHeaderId="BL-7"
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

describe("BillingMailModal: 表示", () => {
  it("請求書の送信の見出しと、対象の請求IDを出す", () => {
    renderModal();
    expect(screen.getByText("📧 請求書の送信")).toBeInTheDocument();
    expect(screen.getByText("対象請求ID")).toBeInTheDocument();
    expect(screen.getByDisplayValue("BL-7")).toBeDisabled();
  });

  it("宛先を登録済みの連絡先に限る時は、宛先を手入力できない", () => {
    renderModal({ restrictToRegisteredContacts: true });
    expect(screen.getByPlaceholderText("example@customer.com")).toHaveAttribute("readonly");
  });
});
