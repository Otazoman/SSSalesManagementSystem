import { describe, it, expect, vi } from "vitest";
import { sendDocumentMail } from "./send-document-mail";

describe("sendDocumentMail", () => {
  it("宛先が不正なら確認も送信もしない", async () => {
    const confirm = vi.fn(async () => true);
    const send = vi.fn(async () => true);
    const closeModal = vi.fn();
    await sendDocumentMail({ documentLabel: "見積書", documentId: "Q1", recipientEmail: "abc", confirm, send, closeModal });
    expect(confirm).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(closeModal).not.toHaveBeenCalled();
  });

  it("確認で取り消したら送信しない", async () => {
    const confirm = vi.fn(async () => false);
    const send = vi.fn(async () => true);
    await sendDocumentMail({ documentLabel: "注文請書", documentId: "O1", recipientEmail: "a@b.jp", confirm, send, closeModal: vi.fn() });
    expect(confirm).toHaveBeenCalledWith("注文請書 [ O1 ] を以下の宛先へ送信しますか？\n送信先: a@b.jp");
    expect(send).not.toHaveBeenCalled();
  });

  it("送信が成功した時だけモーダルを閉じる", async () => {
    const closeModal = vi.fn();
    await sendDocumentMail({ documentLabel: "売上関連書類", documentId: "I1", recipientEmail: "a@b.jp", confirm: async () => true, send: async () => false, closeModal });
    expect(closeModal).not.toHaveBeenCalled();
    await sendDocumentMail({ documentLabel: "売上関連書類", documentId: "I1", recipientEmail: "a@b.jp", confirm: async () => true, send: async (email) => email === "a@b.jp", closeModal });
    expect(closeModal).toHaveBeenCalledTimes(1);
  });

  it("送信の処理が無ければ何もしない", async () => {
    const closeModal = vi.fn();
    await sendDocumentMail({ documentLabel: "見積書", documentId: "Q1", recipientEmail: "a@b.jp", confirm: async () => true, closeModal });
    expect(closeModal).not.toHaveBeenCalled();
  });
});
