// TSK-019: ForgotPasswordForm のテスト(メール入力・送信・メッセージ表示・ログイン画面への戻り)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockUseForgotPassword = vi.fn();
vi.mock("../_hooks/useForgotPassword", () => ({
  useForgotPassword: () => mockUseForgotPassword(),
}));

async function importForm() {
  const mod = await import("./ForgotPasswordForm");
  return mod.ForgotPasswordForm;
}

function baseState(overrides: Record<string, unknown> = {}) {
  return {
    email: "",
    setEmail: vi.fn(),
    error: "",
    message: "",
    loading: false,
    handleRequestReset: vi.fn((e: { preventDefault: () => void }) => e.preventDefault()),
    router: { push: vi.fn() },
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("ForgotPasswordForm", () => {
  it("メールアドレス入力の変更は setEmail に渡す", async () => {
    const state = baseState();
    mockUseForgotPassword.mockReturnValue(state);
    const ForgotPasswordForm = await importForm();

    render(<ForgotPasswordForm />);

    fireEvent.change(screen.getByPlaceholderText("name@example.com"), {
      target: { value: "user@example.com" },
    });
    expect(state.setEmail).toHaveBeenCalledWith("user@example.com");
  });

  it("フォーム送信で handleRequestReset を呼ぶ", async () => {
    const state = baseState();
    mockUseForgotPassword.mockReturnValue(state);
    const ForgotPasswordForm = await importForm();

    const { container } = render(<ForgotPasswordForm />);
    fireEvent.submit(container.querySelector("form")!);

    expect(state.handleRequestReset).toHaveBeenCalledTimes(1);
  });

  it("送信中は文言が変わりボタンが無効になる", async () => {
    mockUseForgotPassword.mockReturnValue(baseState({ loading: true }));
    const ForgotPasswordForm = await importForm();

    render(<ForgotPasswordForm />);

    expect(screen.getByRole("button", { name: "配信リクエスト送信中..." })).toBeDisabled();
  });

  it("error / message をそれぞれ警告・成功のバナーに表示する", async () => {
    mockUseForgotPassword.mockReturnValue(baseState({ error: "送信できませんでした" }));
    const ForgotPasswordForm = await importForm();
    const { unmount } = render(<ForgotPasswordForm />);
    expect(screen.getByText("⚠️ 送信できませんでした")).toBeInTheDocument();
    unmount();

    mockUseForgotPassword.mockReturnValue(baseState({ message: "メールを送りました" }));
    render(<ForgotPasswordForm />);
    expect(screen.getByText("✅ メールを送りました")).toBeInTheDocument();
  });

  it("「ログイン画面へ戻る」で /login へ遷移する", async () => {
    const state = baseState();
    mockUseForgotPassword.mockReturnValue(state);
    const ForgotPasswordForm = await importForm();

    render(<ForgotPasswordForm />);

    fireEvent.click(screen.getByText("ログイン画面へ戻る"));
    expect(state.router.push).toHaveBeenCalledWith("/login");
  });
});
