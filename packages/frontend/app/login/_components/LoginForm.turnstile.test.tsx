// パスワード入力画面に、Turnstile のウィジェットの置き場が出ることの確認(サイトキーがある時だけ)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render } from "@testing-library/react";

const mockUseAuth = vi.fn();
vi.mock("../_hooks/useAuth", () => ({ useAuth: () => mockUseAuth() }));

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
    handleVerifyOtp: vi.fn(),
    handleResendOtp: vi.fn(),
    backToPassword: vi.fn(),
    turnstileEnabled: false,
    turnstileContainerRef: vi.fn(),
    ...overrides,
  };
}

afterEach(() => vi.clearAllMocks());

describe("LoginForm: Turnstile のウィジェットの置き場", () => {
  it("サイトキーが有効な時は、ウィジェットの要素を ref で受け取れる位置に出す", async () => {
    const containerRef = vi.fn((el: HTMLDivElement | null) => {
      if (el) el.setAttribute("data-turnstile", "mounted");
    });
    mockUseAuth.mockReturnValue(baseAuth({ turnstileEnabled: true, turnstileContainerRef: containerRef }));
    const { LoginForm } = await import("./LoginForm");

    const { container } = render(<LoginForm />);

    expect(container.querySelector("[data-turnstile='mounted']")).not.toBeNull();
    expect(containerRef).toHaveBeenCalled();
  });

  it("サイトキーが無い時は、ウィジェットの要素を出さない", async () => {
    mockUseAuth.mockReturnValue(baseAuth({ turnstileEnabled: false }));
    const { LoginForm } = await import("./LoginForm");

    const { container } = render(<LoginForm />);

    expect(container.querySelector("[data-turnstile]")).toBeNull();
  });
});
