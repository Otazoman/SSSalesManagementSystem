// TSK-019: useSetupAdmin のテスト(初期管理者登録の直アクセスガード・一致確認・登録送信と完了後の遷移)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { SyntheticEvent } from "react";
import { useSetupAdmin } from "./useSetupAdmin";

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const { mockPush, mockReplace } = vi.hoisted(() => ({ mockPush: vi.fn(), mockReplace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const event = { preventDefault: vi.fn() } as unknown as SyntheticEvent<HTMLFormElement>;

// 直アクセスガード(/api/users/count)の結果を指定して fetch を差し替える
function stubCount(totalUsers: number) {
  const spy = vi.fn(async (url: string) => {
    if (url === "/api/users/count") return jsonResponse({ totalUsers });
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

function fillForm(result: { current: ReturnType<typeof useSetupAdmin> }) {
  act(() => {
    result.current.setSetupToken("SETUP-TOKEN-DUMMY");
    result.current.setName("管理者太郎");
    result.current.setEmail("user@example.com");
    result.current.setPassword("Password#1");
    result.current.setConfirmPassword("Password#1");
  });
}

beforeEach(() => {
  mockPush.mockReset();
  mockReplace.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useSetupAdmin: 直アクセスガード", () => {
  it("ユーザーが0人のときは画面を表示する(isChecking が false になり、ログインへは飛ばさない)", async () => {
    stubCount(0);

    const { result } = renderHook(() => useSetupAdmin());

    await waitFor(() => expect(result.current.isChecking).toBe(false));
    expect(mockReplace).not.toHaveBeenCalled();
    expect(result.current.empNum).toBe("admin");
  });

  it("既にユーザーが1人以上いるときは即座にログイン画面へ飛ばす", async () => {
    stubCount(3);

    const { result } = renderHook(() => useSetupAdmin());

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/login"));
    expect(result.current.isChecking).toBe(true);
  });

  it("カウントAPIが失敗したら安全側に倒してログイン画面へ飛ばす", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => jsonResponse({ message: "error" }, 500)));

    renderHook(() => useSetupAdmin());

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/login"));
  });
});

describe("useSetupAdmin: 登録の送信", () => {
  it("パスワードと確認用が一致しないときは送信せずエラーを出す", async () => {
    const spy = stubCount(0);
    const { result } = renderHook(() => useSetupAdmin());
    await waitFor(() => expect(result.current.isChecking).toBe(false));

    act(() => {
      result.current.setPassword("Password#1");
      result.current.setConfirmPassword("Password#2");
    });
    await act(async () => {
      await result.current.handleSubmit(event);
    });

    expect(result.current.error).toBe("パスワードと確認用パスワードが一致しません");
    expect(result.current.isLoading).toBe(false);
    const posted = spy.mock.calls.find((c) => String(c[0]) === "/api/users/setup-admin");
    expect(posted).toBeUndefined();
  });

  it("成功時は入力内容と社員番号 admin を POST し、完了メッセージを出して3秒後にログインへ移る", async () => {
    const spy = vi.fn<FetchMock>(async (input) => {
      const url = String(input);
      if (url === "/api/users/count") return jsonResponse({ totalUsers: 0 });
      return jsonResponse({ message: "ok" });
    });
    vi.stubGlobal("fetch", spy);
    const { result } = renderHook(() => useSetupAdmin());
    await waitFor(() => expect(result.current.isChecking).toBe(false));
    fillForm(result);

    vi.useFakeTimers();
    await act(async () => {
      await result.current.handleSubmit(event);
    });

    const call = spy.mock.calls.find((c) => String(c[0]) === "/api/users/setup-admin");
    expect(call?.[1]).toMatchObject({ method: "POST", credentials: "include" });
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      setupToken: "SETUP-TOKEN-DUMMY",
      employeeNumber: "admin",
      name: "管理者太郎",
      email: "user@example.com",
      password: "Password#1",
    });
    expect(result.current.success).toContain("初期登録が完了しました");
    expect(result.current.error).toBe("");
    expect(result.current.isLoading).toBe(false);
    expect(mockPush).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(mockPush).toHaveBeenCalledWith("/login");
  });

  it("完了後の移動を待つ間に画面を離れたら、ログイン画面への移動は行わない", async () => {
    const spy = vi.fn<FetchMock>(async (input) => {
      const url = String(input);
      if (url === "/api/users/count") return jsonResponse({ totalUsers: 0 });
      return jsonResponse({ message: "ok" });
    });
    vi.stubGlobal("fetch", spy);
    const { result, unmount } = renderHook(() => useSetupAdmin());
    await waitFor(() => expect(result.current.isChecking).toBe(false));
    fillForm(result);

    vi.useFakeTimers();
    await act(async () => {
      await result.current.handleSubmit(event);
    });
    unmount();

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("サーバーがエラーを返したら、そのメッセージをエラーとして表示する", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/users/count") return jsonResponse({ totalUsers: 0 });
      return jsonResponse({ message: "セットアップトークンが無効です" }, 403);
    }));
    const { result } = renderHook(() => useSetupAdmin());
    await waitFor(() => expect(result.current.isChecking).toBe(false));
    fillForm(result);

    await act(async () => {
      await result.current.handleSubmit(event);
    });

    expect(result.current.error).toBe("セットアップトークンが無効です");
    expect(result.current.success).toBe("");
    expect(result.current.isLoading).toBe(false);
  });
});
