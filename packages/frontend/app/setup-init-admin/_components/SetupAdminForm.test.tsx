// TSK-019: SetupAdminForm のテスト(初期チェック中の表示・従業員番号の固定表示・送信後の無効化)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockUseSetupAdmin = vi.fn();
vi.mock("../_hooks/useSetupAdmin", () => ({
  useSetupAdmin: () => mockUseSetupAdmin(),
}));

async function importForm() {
  const mod = await import("./SetupAdminForm");
  return mod.SetupAdminForm;
}

function baseState(overrides: Record<string, unknown> = {}) {
  return {
    isChecking: false,
    empNum: "EMP001",
    setupToken: "",
    setSetupToken: vi.fn(),
    name: "",
    setName: vi.fn(),
    email: "",
    setEmail: vi.fn(),
    password: "",
    setPassword: vi.fn(),
    confirmPassword: "",
    setConfirmPassword: vi.fn(),
    error: "",
    success: "",
    isLoading: false,
    handleSubmit: vi.fn((e: { preventDefault: () => void }) => e.preventDefault()),
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("SetupAdminForm", () => {
  it("APIチェック中はフォームを出さずインジケータだけ表示する", async () => {
    mockUseSetupAdmin.mockReturnValue(baseState({ isChecking: true }));
    const SetupAdminForm = await importForm();

    const { container } = render(<SetupAdminForm />);

    expect(screen.getByText("システム検証中...")).toBeInTheDocument();
    expect(container.querySelector("form")).toBeNull();
  });

  it("従業員番号はフォームに固定値として表示する(入力欄ではない)", async () => {
    mockUseSetupAdmin.mockReturnValue(baseState());
    const SetupAdminForm = await importForm();

    render(<SetupAdminForm />);

    expect(screen.getByText("EMP001")).toBeInTheDocument();
  });

  it("入力の変更はそれぞれのセッターに渡す", async () => {
    const state = baseState();
    mockUseSetupAdmin.mockReturnValue(state);
    const SetupAdminForm = await importForm();

    render(<SetupAdminForm />);

    fireEvent.change(screen.getByPlaceholderText("デプロイ担当者から共有されたトークン"), {
      target: { value: "dummy-setup-token" },
    });
    fireEvent.change(screen.getByPlaceholderText("例: システム 管理者"), {
      target: { value: "管理 太郎" },
    });
    fireEvent.change(screen.getByPlaceholderText("admin@example.com"), {
      target: { value: "admin@example.com" },
    });
    expect(state.setSetupToken).toHaveBeenCalledWith("dummy-setup-token");
    expect(state.setName).toHaveBeenCalledWith("管理 太郎");
    expect(state.setEmail).toHaveBeenCalledWith("admin@example.com");
  });

  it("パスワード欄は既定のルールの最小文字数(8文字)を要求し、ルールの説明を表示する", async () => {
    mockUseSetupAdmin.mockReturnValue(baseState());
    const SetupAdminForm = await importForm();

    render(<SetupAdminForm />);

    const passwordInputs = document.querySelectorAll('input[type="password"]');
    // [0]はセットアップトークン、[1]と[2]が初期ログインパスワード
    expect(passwordInputs).toHaveLength(3);
    expect(passwordInputs[1]).toHaveAttribute("minlength", "8");
    expect(passwordInputs[2]).toHaveAttribute("minlength", "8");
    expect(screen.getByText("8文字以上にしてください")).toBeInTheDocument();
  });

  it("フォーム送信で handleSubmit を呼ぶ", async () => {
    const state = baseState();
    mockUseSetupAdmin.mockReturnValue(state);
    const SetupAdminForm = await importForm();

    const { container } = render(<SetupAdminForm />);
    fireEvent.submit(container.querySelector("form")!);

    expect(state.handleSubmit).toHaveBeenCalledTimes(1);
  });

  it("登録中は文言が変わりボタンが無効になる", async () => {
    mockUseSetupAdmin.mockReturnValue(baseState({ isLoading: true }));
    const SetupAdminForm = await importForm();

    render(<SetupAdminForm />);

    expect(screen.getByRole("button", { name: "登録中..." })).toBeDisabled();
  });

  it("成功後(success あり)はボタンが無効になり、成功メッセージを表示する", async () => {
    mockUseSetupAdmin.mockReturnValue(baseState({ success: "管理者を登録しました" }));
    const SetupAdminForm = await importForm();

    render(<SetupAdminForm />);

    expect(
      screen.getByRole("button", { name: "管理者としてシステムを有効化する 🚀" }),
    ).toBeDisabled();
    expect(screen.getByText("🎉 管理者を登録しました")).toBeInTheDocument();
  });

  it("errorをエラーバナーに表示する", async () => {
    mockUseSetupAdmin.mockReturnValue(baseState({ error: "トークンが正しくありません" }));
    const SetupAdminForm = await importForm();

    render(<SetupAdminForm />);

    expect(screen.getByText("⚠️ トークンが正しくありません")).toBeInTheDocument();
  });
});
