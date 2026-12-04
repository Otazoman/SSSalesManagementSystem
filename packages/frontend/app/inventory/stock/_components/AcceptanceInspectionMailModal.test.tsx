import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AcceptanceInspectionMailModal, type AcceptanceInspectionContactOption } from "./AcceptanceInspectionMailModal";

// TSK-019: AcceptanceInspectionMailModal のテスト(検収書向けの見出し・対象伝票番号・検収書の送付先に絞った連絡先候補)
const contacts: AcceptanceInspectionContactOption[] = [
  { id: "C1", name: "田中", email: "tanaka@supplier.example" },
  { id: "C2", name: "佐藤", email: "sato@supplier.example" },
];

function renderModal(overrides: Partial<React.ComponentProps<typeof AcceptanceInspectionMailModal>> = {}) {
  const props = {
    receiptId: "RC-2026-0001",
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
  render(<AcceptanceInspectionMailModal {...props} />);
  return props;
}

describe("AcceptanceInspectionMailModal", () => {
  it("検収書の見出しと対象の入庫伝票番号を表示する", () => {
    renderModal();
    expect(screen.getByText("✉️ 検収書の個別メール送信")).toBeTruthy();
    expect(screen.getByText("対象入庫伝票番号")).toBeTruthy();
    expect(screen.getByDisplayValue("RC-2026-0001")).toBeTruthy();
  });

  it("連絡先の候補として取引先担当者を表示し、選ぶとonContactSelectに通知する", () => {
    const onContactSelect = vi.fn();
    renderModal({ onContactSelect });
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    const optionTexts = Array.from(select.options).map((o) => o.textContent ?? "");
    expect(optionTexts.some((t) => t.includes("田中"))).toBe(true);
    expect(optionTexts.some((t) => t.includes("佐藤"))).toBe(true);
    fireEvent.change(select, { target: { value: "C2" } });
    expect(onContactSelect).toHaveBeenCalledWith("C2");
  });

  it("送信先が有効なメールアドレスでなければ送信ボタンは押せない", () => {
    renderModal({ recipientEmail: "not-an-email" });
    expect((screen.getByRole("button", { name: "送信" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("有効な送信先メールアドレスを入力してください")).toBeTruthy();
  });

  it("有効なメールアドレスなら送信ボタンが押せる", () => {
    renderModal({ recipientEmail: "tanaka@supplier.example" });
    expect((screen.getByRole("button", { name: "送信" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("受け取った送信エラーをモーダル内に表示する", () => {
    renderModal({ error: "サイトURLが未設定です" });
    expect(screen.getByText(/サイトURLが未設定です/)).toBeTruthy();
  });

  it("登録済み連絡先に限定する設定では、候補が無いと仕入先の連絡先が無い旨の案内を出す", () => {
    renderModal({ partnerContacts: [], restrictToRegisteredContacts: true });
    expect(screen.getByText(/この仕入先には/)).toBeTruthy();
  });
});
