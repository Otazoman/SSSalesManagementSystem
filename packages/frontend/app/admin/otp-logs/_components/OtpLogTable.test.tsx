// TSK-019: OtpLogTable のテスト(OTPログの表示・確認状態バッジ・ソート通知を確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OtpLogTable } from "./OtpLogTable";
import { OtpDownloadLogRecord } from "../_types";

const logs: OtpDownloadLogRecord[] = [
  {
    id: "log-1",
    documentType: "quote",
    documentId: "QT-0001",
    attachmentId: "att-1",
    email: "verified@example.com",
    expiresAt: null,
    attemptCount: 2,
    verifiedAt: "2026-11-01T00:00:00.000Z",
    createdAt: "2026-10-31T00:00:00.000Z",
    quoteTitle: "見積件名A",
    partnerName: "株式会社テスト",
  },
  {
    id: "log-2",
    documentType: "quote",
    documentId: "QT-0002",
    attachmentId: "att-2",
    email: "pending@example.com",
    expiresAt: null,
    attemptCount: 0,
    verifiedAt: null,
    createdAt: null,
    quoteTitle: null,
    partnerName: null,
  },
];

describe("OtpLogTable", () => {
  it("取引先名・件名・文書IDを表示し、未設定の値は代替文言を表示する", () => {
    render(<OtpLogTable logs={logs} />);
    expect(screen.getByText("株式会社テスト")).toBeInTheDocument();
    expect(screen.getByText("見積件名A")).toBeInTheDocument();
    expect(screen.getByText("QT-0001")).toBeInTheDocument();
    expect(screen.getByText("不明な取引先")).toBeInTheDocument();
    expect(screen.getByText("(件名なし)")).toBeInTheDocument();
  });

  it("verifiedAtの有無で確認済み/未確認のバッジを切り替える", () => {
    render(<OtpLogTable logs={logs} />);
    expect(screen.getByText("✅ ダウンロード確認済み")).toBeInTheDocument();
    expect(screen.getByText("未確認/失敗")).toBeInTheDocument();
  });

  it("createdAtがnullの場合は発行日時に「-」を表示する", () => {
    render(<OtpLogTable logs={logs} />);
    expect(screen.getByText("-")).toBeInTheDocument();
  });

  it("試行回数とメールアドレスを表示する", () => {
    render(<OtpLogTable logs={logs} />);
    expect(screen.getByText("verified@example.com")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("データが0件の場合は空メッセージを表示する", () => {
    render(<OtpLogTable logs={[]} />);
    expect(screen.getByText("該当するデータはありません")).toBeInTheDocument();
  });

  it("ソート可能な列のヘッダークリックでonSortChangeに列キーを渡す", async () => {
    const onSortChange = vi.fn();
    render(<OtpLogTable logs={logs} onSortChange={onSortChange} />);
    await userEvent.click(screen.getByText("OTP発行日時"));
    expect(onSortChange).toHaveBeenCalledWith("createdAt", false);
  });
});
