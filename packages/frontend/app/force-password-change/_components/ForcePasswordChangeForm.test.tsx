// TSK-019: ForcePasswordChangeForm のテスト(ユーザー名の表示・パスワード方針の表示・送信と入力の受け渡し)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockUseForcePasswordChange = vi.fn();
vi.mock("../_hooks/useForcePasswordChange", () => ({
  useForcePasswordChange: () => mockUseForcePasswordChange(),
}));

const mockPasswordPolicy = vi.fn();
vi.mock("../../_shared/hooks/use-password-policy-description", () => ({
  usePasswordPolicyDescription: () => mockPasswordPolicy(),
}));

async function importForm() {
  const mod = await import("./ForcePasswordChangeForm");
  return mod.ForcePasswordChangeForm;
}

function baseState(overrides: Record<string, unknown> = {}) {
  return {
    userName: "テスト太郎",
    currentPassword: "",
    setCurrentPassword: vi.fn(),
    newPassword: "",
    setNewPassword: vi.fn(),
    confirmPassword: "",
    setConfirmPassword: vi.fn(),
    error: "",
    message: "",
    loading: false,
    handleUpdatePassword: vi.fn((e: { preventDefault: () => void }) => e.preventDefault()),
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("ForcePasswordChangeForm", () => {
  it("ユーザー名を含む案内文を表示する", async () => {
    mockUseForcePasswordChange.mockReturnValue(baseState());
    mockPasswordPolicy.mockReturnValue(null);
    const ForcePasswordChangeForm = await importForm();

    render(<ForcePasswordChangeForm />);

    expect(screen.getByText(/テスト太郎/)).toBeInTheDocument();
  });

  it("パスワード方針の説明があるときだけ新しいパスワード欄の下に表示する", async () => {
    mockUseForcePasswordChange.mockReturnValue(baseState());
    mockPasswordPolicy.mockReturnValue("12文字以上で、数字を含めてください");
    const ForcePasswordChangeForm = await importForm();
    const { unmount } = render(<ForcePasswordChangeForm />);
    expect(screen.getByText("12文字以上で、数字を含めてください")).toBeInTheDocument();
    unmount();

    mockPasswordPolicy.mockReturnValue(null);
    render(<ForcePasswordChangeForm />);
    expect(screen.queryByText("12文字以上で、数字を含めてください")).not.toBeInTheDocument();
  });

  it("3つの入力欄の変更はそれぞれのセッターに渡す", async () => {
    const state = baseState();
    mockUseForcePasswordChange.mockReturnValue(state);
    mockPasswordPolicy.mockReturnValue(null);
    const ForcePasswordChangeForm = await importForm();

    render(<ForcePasswordChangeForm />);

    const passwordInputs = document.querySelectorAll('input[type="password"]');
    expect(passwordInputs).toHaveLength(3);
    fireEvent.change(passwordInputs[0], { target: { value: "Old#Pass1" } });
    fireEvent.change(passwordInputs[1], { target: { value: "New#Pass1" } });
    fireEvent.change(passwordInputs[2], { target: { value: "New#Pass1" } });
    expect(state.setCurrentPassword).toHaveBeenCalledWith("Old#Pass1");
    expect(state.setNewPassword).toHaveBeenCalledWith("New#Pass1");
    expect(state.setConfirmPassword).toHaveBeenCalledWith("New#Pass1");
  });

  it("フォーム送信で handleUpdatePassword を呼ぶ", async () => {
    const state = baseState();
    mockUseForcePasswordChange.mockReturnValue(state);
    mockPasswordPolicy.mockReturnValue(null);
    const ForcePasswordChangeForm = await importForm();

    const { container } = render(<ForcePasswordChangeForm />);
    fireEvent.submit(container.querySelector("form")!);

    expect(state.handleUpdatePassword).toHaveBeenCalledTimes(1);
  });

  it("送信中は文言が変わりボタンが無効になる", async () => {
    mockUseForcePasswordChange.mockReturnValue(baseState({ loading: true }));
    mockPasswordPolicy.mockReturnValue(null);
    const ForcePasswordChangeForm = await importForm();

    render(<ForcePasswordChangeForm />);

    expect(screen.getByRole("button", { name: "更新処理を実行中..." })).toBeDisabled();
  });

  it("errorとmessageをそれぞれ警告・成功のバナーに表示する", async () => {
    mockUseForcePasswordChange.mockReturnValue(
      baseState({ error: "現在のパスワードが違います", message: "更新しました" }),
    );
    mockPasswordPolicy.mockReturnValue(null);
    const ForcePasswordChangeForm = await importForm();

    render(<ForcePasswordChangeForm />);

    expect(screen.getByText("⚠️ 現在のパスワードが違います")).toBeInTheDocument();
    expect(screen.getByText("✅ 更新しました")).toBeInTheDocument();
  });
});
