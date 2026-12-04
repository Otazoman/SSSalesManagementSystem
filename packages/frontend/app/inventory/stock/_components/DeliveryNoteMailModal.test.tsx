import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { DeliveryNoteMailModal, type DeliveryNoteContactOption } from "./DeliveryNoteMailModal";

// TSK-019: DeliveryNoteMailModal のテスト(納品書の見出し・対象出庫伝票番号・納品書の送付先に絞った連絡先候補・送信ボタンの有効条件)
const contacts: DeliveryNoteContactOption[] = [
  { id: "C1", name: "鈴木", email: "suzuki@customer.example" },
];

function renderModal(overrides: Partial<React.ComponentProps<typeof DeliveryNoteMailModal>> = {}) {
  const props = {
    shipmentHeaderId: "SH-2026-0007",
    recipientEmail: "",
    setRecipientEmail: vi.fn(),
    partnerContacts: contacts,
    selectedContactId: "",
    onContactSelect: vi.fn(),
    onClose: vi.fn(),
    onSend: vi.fn(),
    isMailSending: false,
    ...overrides,
  };
  render(<DeliveryNoteMailModal {...props} />);
  return props;
}

describe("DeliveryNoteMailModal", () => {
  it("納品書の見出しと対象の出庫伝票番号を表示する", () => {
    renderModal();
    expect(screen.getByText("✉️ 納品書の個別メール送信")).toBeTruthy();
    expect(screen.getByText("対象出庫伝票番号")).toBeTruthy();
    expect(screen.getByDisplayValue("SH-2026-0007")).toBeTruthy();
  });

  it("連絡先の候補に取引先担当者が含まれる", () => {
    renderModal();
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    expect(Array.from(select.options).some((o) => (o.textContent ?? "").includes("鈴木"))).toBe(true);
  });

  it("送信先メールアドレスが空の間は送信ボタンを押せない", () => {
    renderModal({ recipientEmail: "" });
    expect((screen.getByRole("button", { name: "送信" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("送信中は送信ボタンが「送信中...」になり押せない(有効なアドレスでも)", () => {
    renderModal({ recipientEmail: "suzuki@customer.example", isMailSending: true });
    expect((screen.getByRole("button", { name: "送信中..." }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("有効なアドレスで送信ボタンを押すとonSendが呼ばれる", () => {
    const { onSend } = renderModal({ recipientEmail: "suzuki@customer.example" });
    const button = screen.getByRole("button", { name: "送信" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});
