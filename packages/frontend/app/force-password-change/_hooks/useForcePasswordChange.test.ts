// TSK-019: useForcePasswordChange のテスト(初回のパスワード変更。プロフィール取得・一致確認・送信・完了後の遷移)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { SyntheticEvent } from "react";
import { useForcePasswordChange } from "./useForcePasswordChange";

const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: () => {} }),
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const event = { preventDefault: vi.fn() } as unknown as SyntheticEvent;

// 初回表示時の /api/auth/profile 取得を成功させる
function stubProfile(extra: Record<string, unknown> = {}) {
  const fetchSpy = vi.fn(async (url: string) => {
    if (url === "/api/auth/profile") return jsonResponse({ id: "user-1", name: "テスト太郎", ...extra });
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

function findCall(spy: ReturnType<typeof vi.fn>, url: string) {
  return spy.mock.calls.find((c) => String(c[0]) === url);
}

beforeEach(() => {
  mockPush.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useForcePasswordChange: 初回表示(プロフィール取得)", () => {
  it("マウント時に /api/auth/profile を取得し、ユーザー名を反映する", async () => {
    const spy = stubProfile();

    const { result } = renderHook(() => useForcePasswordChange(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.userName).toBe("テスト太郎"));
    const call = findCall(spy, "/api/auth/profile");
    expect(call?.[1]).toMatchObject({ method: "GET", credentials: "include" });
  });

  it("プロフィール取得が失敗したらログイン画面へ戻す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ message: "unauthorized" }, 401)));

    renderHook(() => useForcePasswordChange(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/login"));
  });

  it("通信自体が失敗したらログイン画面へ戻す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("network down");
    }));

    renderHook(() => useForcePasswordChange(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/login"));
  });
});

describe("useForcePasswordChange: パスワード変更の送信", () => {
  it("新しいパスワードと確認用が一致しないときは送信せずエラーを出す", async () => {
    const spy = stubProfile();
    const { result } = renderHook(() => useForcePasswordChange(), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.userName).toBe("テスト太郎"));

    act(() => {
      result.current.setCurrentPassword("Old#Pass1");
      result.current.setNewPassword("Password#1");
      result.current.setConfirmPassword("Password#2");
    });
    await act(async () => {
      await result.current.handleUpdatePassword(event);
    });

    expect(result.current.error).toBe("新しいパスワードと確認用パスワードが一致しません");
    expect(findCall(spy, "/api/users/change-password")).toBeUndefined();
    expect(result.current.loading).toBe(false);
  });

  it("成功時は userId・現在/新しいパスワードを POST し、完了メッセージを出して2.5秒後にログイン画面へ移る", async () => {
    const spy = vi.fn(async (url: string) => {
      if (url === "/api/auth/profile") return jsonResponse({ id: "user-1", name: "テスト太郎" });
      return jsonResponse({ message: "ok" });
    });
    vi.stubGlobal("fetch", spy);
    const { result } = renderHook(() => useForcePasswordChange(), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.userName).toBe("テスト太郎"));

    act(() => {
      result.current.setCurrentPassword("Old#Pass1");
      result.current.setNewPassword("Password#1");
      result.current.setConfirmPassword("Password#1");
    });

    vi.useFakeTimers();
    await act(async () => {
      await result.current.handleUpdatePassword(event);
    });

    const call = findCall(spy, "/api/users/change-password");
    expect(call?.[1]).toMatchObject({ method: "POST", credentials: "include" });
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      userId: "user-1",
      currentPassword: "Old#Pass1",
      newPassword: "Password#1",
    });
    expect(result.current.message).toContain("パスワードを初期化しました");
    expect(result.current.error).toBe("");
    expect(result.current.loading).toBe(false);
    expect(mockPush).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(mockPush).toHaveBeenCalledWith("/login");
  });

  it("完了後の移動を待つ間に画面を離れたら、ログイン画面への移動は行わない", async () => {
    const spy = vi.fn(async (url: string) => {
      if (url === "/api/auth/profile") return jsonResponse({ id: "user-1", name: "テスト太郎" });
      return jsonResponse({ message: "ok" });
    });
    vi.stubGlobal("fetch", spy);
    const { result, unmount } = renderHook(() => useForcePasswordChange(), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.userName).toBe("テスト太郎"));

    act(() => {
      result.current.setCurrentPassword("Old#Pass1");
      result.current.setNewPassword("Password#1");
      result.current.setConfirmPassword("Password#1");
    });

    vi.useFakeTimers();
    await act(async () => {
      await result.current.handleUpdatePassword(event);
    });
    unmount();

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("サーバーがエラーを返したら、そのメッセージを表示しメッセージは出さない", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/profile") return jsonResponse({ id: "user-1", name: "テスト太郎" });
      return jsonResponse({ message: "現在のパスワードが違います" }, 400);
    }));
    const { result } = renderHook(() => useForcePasswordChange(), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(result.current.userName).toBe("テスト太郎"));

    act(() => {
      result.current.setCurrentPassword("Wrong#Pass1");
      result.current.setNewPassword("Password#1");
      result.current.setConfirmPassword("Password#1");
    });
    await act(async () => {
      await result.current.handleUpdatePassword(event);
    });

    expect(result.current.error).toBe("現在のパスワードが違います");
    expect(result.current.message).toBe("");
    expect(result.current.loading).toBe(false);
    expect(mockPush).not.toHaveBeenCalledWith("/login");
  });
});
