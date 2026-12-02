// TSK-019: PasswordForm のテスト(パスワード変更フォーム・一致確認・送信結果の表示・ポリシー説明の表示)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PasswordForm } from "./PasswordForm";

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

vi.mock("../../_shared/hooks/use-password-policy-description", () => ({
  usePasswordPolicyDescription: () => "12文字以上で、数字を含めてください",
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// 入力欄は label と紐づいていないため、表示順(現在・新規・確認用)で取る
function passwordInputs() {
  return screen.getAllByPlaceholderText("••••••••") as HTMLInputElement[];
}

function fillAndSubmit(current: string, next: string, confirm: string) {
  const [currentInput, nextInput, confirmInput] = passwordInputs();
  fireEvent.change(currentInput, { target: { value: current } });
  fireEvent.change(nextInput, { target: { value: next } });
  fireEvent.change(confirmInput, { target: { value: confirm } });
  fireEvent.submit(screen.getByRole("button", { name: "パスワードを更新する" }).closest("form") as HTMLFormElement);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PasswordForm: 表示", () => {
  it("現在・新しい・確認用の3つのパスワード欄と、ポリシーの説明を出す", () => {
    render(<PasswordForm userId="user-1" />);

    expect(passwordInputs()).toHaveLength(3);
    expect(screen.getByText("12文字以上で、数字を含めてください")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "パスワードを更新する" })).toBeInTheDocument();
  });
});

describe("PasswordForm: 送信", () => {
  it("新しいパスワードと確認用が違うときは送信せずエラーを出す", () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    render(<PasswordForm userId="user-1" />);

    fillAndSubmit("Old#Pass1", "Password#1", "Password#2");

    expect(screen.getByText("新しいパスワードと確認用パスワードが一致しません")).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it("成功時は userId と各パスワードを POST し、完了メッセージを出して入力欄を空にする", async () => {
    const spy = vi.fn<FetchMock>(async () => jsonResponse({ message: "ok" }));
    vi.stubGlobal("fetch", spy);
    render(<PasswordForm userId="user-1" />);

    fillAndSubmit("Old#Pass1", "Password#1", "Password#1");

    expect(await screen.findByText("パスワードを正常に更新しました")).toBeInTheDocument();
    const call = spy.mock.calls[0];
    expect(String(call[0])).toBe("/api/users/change-password");
    expect(call[1]).toMatchObject({ method: "POST", credentials: "include" });
    expect(JSON.parse(String(call[1]?.body))).toEqual({
      userId: "user-1",
      currentPassword: "Old#Pass1",
      newPassword: "Password#1",
    });
    passwordInputs().forEach((input) => expect(input.value).toBe(""));
  });

  it("サーバーがエラーを返したら、そのメッセージを表示する", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => jsonResponse({ message: "現在のパスワードが違います" }, 400)));
    render(<PasswordForm userId="user-1" />);

    fillAndSubmit("Wrong#Pass1", "Password#1", "Password#1");

    expect(await screen.findByText("現在のパスワードが違います")).toBeInTheDocument();
    expect(screen.queryByText("パスワードを正常に更新しました")).not.toBeInTheDocument();
  });

  it("エラーに message が無いときは既定のエラーを出す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => jsonResponse({}, 500)));
    render(<PasswordForm userId="user-1" />);

    fillAndSubmit("Old#Pass1", "Password#1", "Password#1");

    await waitFor(() => expect(screen.getByText("パスワードの変更に失敗しました")).toBeInTheDocument());
  });
});
