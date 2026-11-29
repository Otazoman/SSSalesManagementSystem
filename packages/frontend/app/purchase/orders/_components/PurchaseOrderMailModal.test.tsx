import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { PurchaseOrderMailModal } from "./PurchaseOrderMailModal";

// TSK-019: PurchaseOrderMailModal のテスト(発注書のメール送信モーダルは共通部品 MailSendModal に、発注の題・対象・案内文を渡すだけの薄い包み)
// ここでは渡す値(発注向けの固定の文言)と、送信まわりの値がそのまま渡ることを確かめる。

const seen = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));

vi.mock("../../../_shared/ui/MailSendModal", () => ({
  MailSendModal: (props: Record<string, unknown>) => {
    seen.props = props;
    return <div data-testid="mail-send-modal" />;
  },
}));

describe("PurchaseOrderMailModal", () => {
  it("発注の題・対象発注ID・仕入先向けの案内を固定で渡し、送信の値はそのまま渡す", () => {
    const onClose = vi.fn();
    const onSend = vi.fn();
    const onContactSelect = vi.fn();
    const setRecipientEmail = vi.fn();
    const contacts = [{ id: "C-1", name: "担当A", email: "a@example.test" }];

    render(
      <PurchaseOrderMailModal
        orderId="PO-7"
        recipientEmail=""
        setRecipientEmail={setRecipientEmail}
        supplierContacts={contacts}
        selectedContactId=""
        restrictToRegisteredContacts
        onContactSelect={onContactSelect}
        onClose={onClose}
        onSend={onSend}
        isMailSending={false}
        error="送信できません"
      />,
    );

    expect(screen.getByTestId("mail-send-modal")).toBeInTheDocument();
    expect(seen.props).toMatchObject({
      title: "🚀 発注書の個別メール送信",
      targetLabel: "対象発注ID",
      targetId: "PO-7",
      contacts,
      documentType: "purchase_order",
      restrictToRegisteredContacts: true,
      partnerWord: "仕入先",
      manualHint: "※取引先担当者マスタから選択、あるいは手入力で指定できます。",
      placeholder: "example@supplier.com",
      recipientEmail: "",
      selectedContactId: "",
      isMailSending: false,
      error: "送信できません",
      onClose,
      onSend,
      onContactSelect,
      setRecipientEmail,
    });
  });
});
