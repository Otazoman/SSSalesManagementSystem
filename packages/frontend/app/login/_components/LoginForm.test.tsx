// TSK-019: LoginForm のテスト(ログイン方式の切替・OTP画面の出し分け・送信とエラー表示)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockUseAuth = vi.fn();
vi.mock("../_hooks/useAuth", () => ({
  useAuth: () => mockUseAuth(),
}));

async function importForm() {
  const mod = await import("./LoginForm");
  return mod.LoginForm;
}

function baseAuth(overrides: Record<string, unknown> = {}) {
  return {
    loginMode: "email",
    setLoginMode: vi.fn(),
    email: "",
    setEmail: vi.fn(),
    employeeNumber: "",
    setEmployeeNumber: vi.fn(),
    password: "",
    setPassword: vi.fn(),
    error: "",
    loading: false,
    handleSignIn: vi.fn((e: { preventDefault: () => void }) => e.preventDefault()),
    router: { push: vi.fn() },
    otpChallenge: null,
    otpCode: "",
    setOtpCode: vi.fn(),
    info: "",
    resendWaitSeconds: 0,
    handleVerifyOtp: vi.fn((e: { preventDefault: () => void }) => e.preventDefault()),
    handleResendOtp: vi.fn(),
    backToPassword: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("LoginForm(パスワード入力画面)", () => {
  it("初期表示はメールアドレス入力欄とパスワード欄を出し、従業員番号欄は出さない", async () => {
    mockUseAuth.mockReturnValue(baseAuth());
    const LoginForm = await importForm();

    render(<LoginForm />);

    expect(screen.getByPlaceholderText("name@example.com")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("EMP-0001")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("••••••••")).toHaveAttribute("type", "password");
  });

  it("loginModeが employeeNumber のときは従業員番号欄を出す", async () => {
    mockUseAuth.mockReturnValue(baseAuth({ loginMode: "employeeNumber" }));
    const LoginForm = await importForm();

    render(<LoginForm />);

    expect(screen.getByPlaceholderText("EMP-0001")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("name@example.com")).not.toBeInTheDocument();
  });

  it("方式ボタンを押すと setLoginMode に対応する方式を渡す", async () => {
    const auth = baseAuth();
    mockUseAuth.mockReturnValue(auth);
    const LoginForm = await importForm();

    render(<LoginForm />);

    fireEvent.click(screen.getByText("従業員番号でログイン"));
    expect(auth.setLoginMode).toHaveBeenLastCalledWith("employeeNumber");
    fireEvent.click(screen.getByText("メールアドレスでログイン"));
    expect(auth.setLoginMode).toHaveBeenLastCalledWith("email");
  });

  it("入力欄の変更は対応するセッターを呼ぶ", async () => {
    const auth = baseAuth();
    mockUseAuth.mockReturnValue(auth);
    const LoginForm = await importForm();

    render(<LoginForm />);

    fireEvent.change(screen.getByPlaceholderText("name@example.com"), {
      target: { value: "user@example.com" },
    });
    fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "Password#1" },
    });
    expect(auth.setEmail).toHaveBeenCalledWith("user@example.com");
    expect(auth.setPassword).toHaveBeenCalledWith("Password#1");
  });

  it("フォーム送信で handleSignIn を呼ぶ", async () => {
    const auth = baseAuth();
    mockUseAuth.mockReturnValue(auth);
    const LoginForm = await importForm();

    const { container } = render(<LoginForm />);
    fireEvent.submit(container.querySelector("form")!);

    expect(auth.handleSignIn).toHaveBeenCalledTimes(1);
  });

  it("loading中はボタン文言が変わり無効になる", async () => {
    mockUseAuth.mockReturnValue(baseAuth({ loading: true }));
    const LoginForm = await importForm();

    render(<LoginForm />);

    const button = screen.getByRole("button", { name: "セキュリティ検証中..." });
    expect(button).toBeDisabled();
  });

  it("errorがあるとエラーバナーに表示する", async () => {
    mockUseAuth.mockReturnValue(baseAuth({ error: "パスワードが違います" }));
    const LoginForm = await importForm();

    render(<LoginForm />);

    expect(screen.getByText("⚠️ パスワードが違います")).toBeInTheDocument();
  });

  it("「パスワードをお忘れですか？」で /forgot-password へ遷移する", async () => {
    const auth = baseAuth();
    mockUseAuth.mockReturnValue(auth);
    const LoginForm = await importForm();

    render(<LoginForm />);

    fireEvent.click(screen.getByText("パスワードをお忘れですか？"));
    expect(auth.router.push).toHaveBeenCalledWith("/forgot-password");
  });
});

describe("LoginForm(確認コード(OTP)画面)", () => {
  const otpChallenge = {
    channel: "slack",
    digitCount: 6,
    expiresInMinutes: 5,
  };

  it("otpChallengeがあるとOTP入力画面に切り替わり、送信先チャネルを表示する", async () => {
    mockUseAuth.mockReturnValue(baseAuth({ otpChallenge }));
    const LoginForm = await importForm();

    render(<LoginForm />);

    expect(screen.getByText("確認コードの入力")).toBeInTheDocument();
    expect(
      screen.getByText("Slackに送った6桁の確認コードを入力してください(5分間有効)"),
    ).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("name@example.com")).not.toBeInTheDocument();
  });

  it("channelがslack以外ならメールアドレス宛と表示する", async () => {
    mockUseAuth.mockReturnValue(
      baseAuth({ otpChallenge: { ...otpChallenge, channel: "email" } }),
    );
    const LoginForm = await importForm();

    render(<LoginForm />);

    expect(screen.getByText(/登録済みのメールアドレスに送った6桁/)).toBeInTheDocument();
  });

  it("入力された確認コードは数字以外を除いて setOtpCode に渡す", async () => {
    const auth = baseAuth({ otpChallenge });
    mockUseAuth.mockReturnValue(auth);
    const LoginForm = await importForm();

    render(<LoginForm />);

    fireEvent.change(screen.getByPlaceholderText("000000"), {
      target: { value: "12-34ab56" },
    });
    expect(auth.setOtpCode).toHaveBeenCalledWith("123456");
  });

  it("再送は待機秒数が残っている間は無効で、文言に残り秒数を出す", async () => {
    mockUseAuth.mockReturnValue(baseAuth({ otpChallenge, resendWaitSeconds: 30 }));
    const LoginForm = await importForm();

    render(<LoginForm />);

    const resend = screen.getByRole("button", { name: "確認コードを再送(あと30秒)" });
    expect(resend).toBeDisabled();
  });

  it("再送は待機秒数が0になると有効になり、押すと handleResendOtp を呼ぶ", async () => {
    const auth = baseAuth({ otpChallenge, resendWaitSeconds: 0 });
    mockUseAuth.mockReturnValue(auth);
    const LoginForm = await importForm();

    render(<LoginForm />);

    const resend = screen.getByRole("button", { name: "確認コードを再送" });
    expect(resend).toBeEnabled();
    fireEvent.click(resend);
    expect(auth.handleResendOtp).toHaveBeenCalledTimes(1);
  });

  it("「最初からやり直す」は backToPassword を呼ぶ", async () => {
    const auth = baseAuth({ otpChallenge });
    mockUseAuth.mockReturnValue(auth);
    const LoginForm = await importForm();

    render(<LoginForm />);

    fireEvent.click(screen.getByText("← 最初からやり直す"));
    expect(auth.backToPassword).toHaveBeenCalledTimes(1);
  });

  it("OTP画面のフォーム送信で handleVerifyOtp を呼ぶ", async () => {
    const auth = baseAuth({ otpChallenge });
    mockUseAuth.mockReturnValue(auth);
    const LoginForm = await importForm();

    const { container } = render(<LoginForm />);
    fireEvent.submit(container.querySelector("form")!);

    expect(auth.handleVerifyOtp).toHaveBeenCalledTimes(1);
    expect(auth.handleSignIn).not.toHaveBeenCalled();
  });
});
