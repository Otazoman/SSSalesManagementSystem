import { describe, it, expect, vi } from "vitest";
import type { ComponentProps } from "react";
import { render, screen } from "@testing-library/react";
import { QuoteMailModal } from "./QuoteMailModal";

// TSK-019: QuoteMailModal のテスト(見積の送信モーダルの見出し・対象の見積ID・宛先の制限の受け渡し)

function renderModal(overrides: Partial<ComponentProps<typeof QuoteMailModal>> = {}) {
  render(
    <QuoteMailModal
      quoteId="QT-2026-0001-2"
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

describe("QuoteMailModal: 表示", () => {
  it("見積書の個別メール送信の見出しと、対象の見積IDを出す", () => {
    renderModal();
    expect(screen.getByText("🚀 見積書の個別メール送信")).toBeInTheDocument();
    expect(screen.getByText("対象見積ID")).toBeInTheDocument();
    expect(screen.getByDisplayValue("QT-2026-0001-2")).toBeDisabled();
  });

  it("宛先を登録済みの連絡先に限る時は、宛先を手入力できない", () => {
    renderModal({ restrictToRegisteredContacts: true });
    expect(screen.getByPlaceholderText("example@customer.com")).toHaveAttribute("readonly");
  });

  it("宛先を登録済みの連絡先に限らない時は、宛先を手入力できる", () => {
    renderModal({ restrictToRegisteredContacts: false });
    expect(screen.getByPlaceholderText("example@customer.com")).not.toHaveAttribute("readonly");
  });
});
