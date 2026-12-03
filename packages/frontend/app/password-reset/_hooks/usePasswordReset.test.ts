// TSK-019: usePasswordReset のテスト(再設定リンクのトークン取得・一致確認・再設定の送信と完了後の遷移)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { SyntheticEvent } from "react";
import { usePasswordReset } from "./usePasswordReset";

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const { mockPush, mockSearchParams } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockSearchParams: { current: new URLSearchParams("token=RESET-TOKEN-DUMMY") },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: () => {} }),
  useSearchParams: () => mockSearchParams.current,
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const event = { preventDefault: vi.fn() } as unknown as SyntheticEvent;

beforeEach(() => {
  mockPush.mockReset();
  mockSearchParams.current = new URLSearchParams("token=RESET-TOKEN-DUMMY");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usePasswordReset: URLのトークン", () => {
  it("URLの token を読み取って保持する", async () => {
    const { result } = renderHook(() => usePasswordReset());

    await waitFor(() => expect(result.current.token).toBe("RESET-TOKEN-DUMMY"));
    expect(result.current.error).toBe("");
  });

  it("token が無いときはエラーを出す", async () => {
    mockSearchParams.current = new URLSearchParams("");

    const { result } = renderHook(() => usePasswordReset());

    await waitFor(() =>
      expect(result.current.error).toBe(
        "URLトークンが消失しているか無効です。もう一度やり直してください。",
      ),
    );
    expect(result.current.token).toBe("");
  });

  it("token が無い状態で送信すると、通信せず『無効なセッション』を出す", async () => {
    mockSearchParams.current = new URLSearchParams("");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    const { result } = renderHook(() => usePasswordReset());

    await act(async () => {
      await result.current.handleResetSubmit(event);
    });

    expect(result.current.error).toBe("無効なセッションです");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("usePasswordReset: 再設定の送信", () => {
  it("新しいパスワードと確認用が一致しないときは送信せずエラーを出す", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    const { result } = renderHook(() => usePasswordReset());
    await waitFor(() => expect(result.current.token).toBe("RESET-TOKEN-DUMMY"));

    act(() => {
      result.current.setNewPassword("Password#1");
      result.current.setConfirmPassword("Password#2");
    });
    await act(async () => {
      await result.current.handleResetSubmit(event);
    });

    expect(result.current.error).toBe("パスワードが一致しません");
    expect(spy).not.toHaveBeenCalled();
  });

  it("成功時は token と新しいパスワードを POST し、5秒後にログイン画面へ移る", async () => {
    const spy = vi.fn<FetchMock>(async () => jsonResponse({ message: "ok" }));
    vi.stubGlobal("fetch", spy);
    const { result } = renderHook(() => usePasswordReset());
    await waitFor(() => expect(result.current.token).toBe("RESET-TOKEN-DUMMY"));

    act(() => {
      result.current.setNewPassword("Password#1");
      result.current.setConfirmPassword("Password#1");
    });

    vi.useFakeTimers();
    await act(async () => {
      await result.current.handleResetSubmit(event);
    });

    const call = spy.mock.calls[0];
    expect(String(call[0])).toBe("/api/users/reset-password-via-token");
    expect(call[1]).toMatchObject({ method: "POST", credentials: "include" });
    expect(JSON.parse(String(call[1]?.body))).toEqual({
      token: "RESET-TOKEN-DUMMY",
      newPassword: "Password#1",
    });
    expect(result.current.message).toContain("パスワードを正常に書き換えました");
    expect(result.current.error).toBe("");
    expect(result.current.loading).toBe(false);
    expect(mockPush).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(mockPush).toHaveBeenCalledWith("/login");
  });

  it("完了後の移動を待つ間に画面を離れたら、ログイン画面への移動は行わない", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => jsonResponse({ message: "ok" })));
    const { result, unmount } = renderHook(() => usePasswordReset());
    await waitFor(() => expect(result.current.token).toBe("RESET-TOKEN-DUMMY"));

    act(() => {
      result.current.setNewPassword("Password#1");
      result.current.setConfirmPassword("Password#1");
    });

    vi.useFakeTimers();
    await act(async () => {
      await result.current.handleResetSubmit(event);
    });
    unmount();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("サーバーがエラーを返したら、そのメッセージを表示し loading を戻す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => jsonResponse({ message: "トークンの有効期限が切れています" }, 400)));
    const { result } = renderHook(() => usePasswordReset());
    await waitFor(() => expect(result.current.token).toBe("RESET-TOKEN-DUMMY"));

    act(() => {
      result.current.setNewPassword("Password#1");
      result.current.setConfirmPassword("Password#1");
    });
    await act(async () => {
      await result.current.handleResetSubmit(event);
    });

    expect(result.current.error).toBe("トークンの有効期限が切れています");
    expect(result.current.message).toBe("");
    expect(result.current.loading).toBe(false);
    expect(mockPush).not.toHaveBeenCalled();
  });
});
