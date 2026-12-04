import { describe, it, expect, vi } from "vitest";
import type { ComponentProps } from "react";
import { render, screen } from "@testing-library/react";
import { OrderMailModal } from "./OrderMailModal";

// TSK-019: OrderMailModal のテスト(注文請書の送信モーダルの見出し・対象の受注ID・宛先の制限の受け渡し)

function renderModal(overrides: Partial<ComponentProps<typeof OrderMailModal>> = {}) {
  render(
    <OrderMailModal
      orderId="SO-7"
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

describe("OrderMailModal", () => {
  it("注文請書の個別メール送信の見出しと、対象の受注IDを出す", () => {
    renderModal();
    expect(screen.getByText("🚀 注文請書の個別メール送信")).toBeInTheDocument();
    expect(screen.getByText("対象受注ID")).toBeInTheDocument();
    expect(screen.getByDisplayValue("SO-7")).toBeDisabled();
  });

  it("宛先を登録済みの連絡先に限る時は、宛先を手入力できない", () => {
    renderModal({ restrictToRegisteredContacts: true });
    expect(screen.getByPlaceholderText("example@customer.com")).toHaveAttribute("readonly");
  });
});
