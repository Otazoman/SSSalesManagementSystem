// TSK-019: PasswordResetForm のテスト(トークンの有無による入力・送信の無効化、送信ハンドラ)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockUsePasswordReset = vi.fn();
vi.mock("../_hooks/usePasswordReset", () => ({
  usePasswordReset: () => mockUsePasswordReset(),
}));

async function importForm() {
  const mod = await import("./PasswordResetForm");
  return mod.PasswordResetForm;
}

function baseState(overrides: Record<string, unknown> = {}) {
  return {
    token: "dummy-token",
    newPassword: "",
    setNewPassword: vi.fn(),
    confirmPassword: "",
    setConfirmPassword: vi.fn(),
    error: "",
    message: "",
    loading: false,
    handleResetSubmit: vi.fn((e: { preventDefault: () => void }) => e.preventDefault()),
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("PasswordResetForm", () => {
  it("トークンがあるときは入力欄・送信ボタンが有効", async () => {
    mockUsePasswordReset.mockReturnValue(baseState());
    const PasswordResetForm = await importForm();

    render(<PasswordResetForm />);

    const inputs = screen.getAllByPlaceholderText(/新しいパスワード|もう一度入力/);
    inputs.forEach((input) => expect(input).toBeEnabled());
    expect(screen.getByRole("button", { name: "この内容でパスワードを確定する" })).toBeEnabled();
  });

  it("トークンが無いときは入力欄と送信ボタンが無効", async () => {
    mockUsePasswordReset.mockReturnValue(baseState({ token: "" }));
    const PasswordResetForm = await importForm();

    render(<PasswordResetForm />);

    expect(screen.getByPlaceholderText("新しいパスワード")).toBeDisabled();
    expect(screen.getByPlaceholderText("もう一度入力")).toBeDisabled();
    expect(screen.getByRole("button", { name: "この内容でパスワードを確定する" })).toBeDisabled();
  });

  it("入力の変更はそれぞれのセッターに渡す", async () => {
    const state = baseState();
    mockUsePasswordReset.mockReturnValue(state);
    const PasswordResetForm = await importForm();

    render(<PasswordResetForm />);

    fireEvent.change(screen.getByPlaceholderText("新しいパスワード"), {
      target: { value: "Password#1" },
    });
    fireEvent.change(screen.getByPlaceholderText("もう一度入力"), {
      target: { value: "Password#2" },
    });
    expect(state.setNewPassword).toHaveBeenCalledWith("Password#1");
    expect(state.setConfirmPassword).toHaveBeenCalledWith("Password#2");
  });

  it("フォーム送信で handleResetSubmit を呼ぶ", async () => {
    const state = baseState();
    mockUsePasswordReset.mockReturnValue(state);
    const PasswordResetForm = await importForm();

    const { container } = render(<PasswordResetForm />);
    fireEvent.submit(container.querySelector("form")!);

    expect(state.handleResetSubmit).toHaveBeenCalledTimes(1);
  });

  it("送信中は文言が変わりボタンが無効になる", async () => {
    mockUsePasswordReset.mockReturnValue(baseState({ loading: true }));
    const PasswordResetForm = await importForm();

    render(<PasswordResetForm />);

    expect(screen.getByRole("button", { name: "パスワード上書き処理中..." })).toBeDisabled();
  });

  it("成功メッセージは ✅ 付きで表示する", async () => {
    mockUsePasswordReset.mockReturnValue(baseState({ message: "変更しました" }));
    const PasswordResetForm = await importForm();

    render(<PasswordResetForm />);

    expect(screen.getByText("✅ 変更しました")).toBeInTheDocument();
  });
});
