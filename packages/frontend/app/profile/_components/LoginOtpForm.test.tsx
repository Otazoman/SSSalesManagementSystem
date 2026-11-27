import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { LoginOtpForm } from "./LoginOtpForm";

// REQ-031: プロフィールでログイン時の確認コード(OTP)を有効にする
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LoginOtpForm", () => {
  it("会社設定で必須なら「会社設定で必須」と出し、有効にするボタンを出さない", () => {
    render(<LoginOtpForm initialEnabled={false} required />);
    expect(screen.getByText("会社設定で必須")).toBeInTheDocument();
    expect(screen.queryByText(/有効にする\(確認コードを送る\)/)).toBeNull();
  });

  it("有効なら「有効」と出し、無効にするボタンは出さない", () => {
    render(<LoginOtpForm initialEnabled required={false} />);
    expect(screen.getByText("有効")).toBeInTheDocument();
    expect(screen.getByText(/無効にするには管理者に依頼してください/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("無効なら、確認コードを送って、合っていれば有効になる", async () => {
    const fetchSpy = vi.fn(async (url: string) =>
      String(url).endsWith("/start")
        ? json({ challengeId: "ch-1", channel: "email", digitCount: 6, expiresInMinutes: 10 })
        : json({ success: true, message: "ログイン時の確認コード(OTP)を有効にしました" }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    render(<LoginOtpForm initialEnabled={false} required={false} />);

    fireEvent.click(screen.getByText("有効にする(確認コードを送る)"));
    const input = await screen.findByLabelText("確認コード(6桁)");
    const submit = screen.getByText("確認して有効にする");
    expect(submit).toBeDisabled();
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(submit);

    await waitFor(() => expect(screen.getByText("有効")).toBeInTheDocument());
    expect(fetchSpy).toHaveBeenCalledWith("/api/auth/profile/login-otp/verify", expect.objectContaining({ method: "POST" }));
  });

  it("送れない時は理由を表示する", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ success: false, message: "メール送信の設定が必要です" }, 400)));
    render(<LoginOtpForm initialEnabled={false} required={false} />);
    fireEvent.click(screen.getByText("有効にする(確認コードを送る)"));
    expect(await screen.findByText("メール送信の設定が必要です")).toBeInTheDocument();
  });
});
