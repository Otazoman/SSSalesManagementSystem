// TSK-019: useForgotPassword のテスト(再設定案内メールの依頼・成功/失敗の表示・入力欄のクリア)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { SyntheticEvent } from "react";
import { useForgotPassword } from "./useForgotPassword";

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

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

beforeEach(() => {
  mockPush.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useForgotPassword: 再設定案内の依頼", () => {
  it("入力したメールアドレスを POST し、サーバーのメッセージを表示して入力欄を空にする", async () => {
    const spy = vi.fn<FetchMock>(async () => jsonResponse({ message: "案内メールの送信を受け付けました" }));
    vi.stubGlobal("fetch", spy);
    const { result } = renderHook(() => useForgotPassword());

    act(() => {
      result.current.setEmail("user@example.com");
    });
    await act(async () => {
      await result.current.handleRequestReset(event);
    });

    const call = spy.mock.calls[0];
    expect(String(call[0])).toBe("/api/users/forgot-password");
    expect(call[1]).toMatchObject({ method: "POST", credentials: "include" });
    expect(JSON.parse(String(call[1]?.body))).toEqual({ email: "user@example.com" });
    expect(result.current.message).toBe("案内メールの送信を受け付けました");
    expect(result.current.error).toBe("");
    expect(result.current.email).toBe("");
    expect(result.current.loading).toBe(false);
  });

  it("サーバーがメッセージを返さないときは既定の完了メッセージを出す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => jsonResponse({})));
    const { result } = renderHook(() => useForgotPassword());

    await act(async () => {
      await result.current.handleRequestReset(event);
    });

    expect(result.current.message).toBe("再設定案内メールの送信を予約しました");
  });

  it("失敗時はサーバーのメッセージを表示し、入力欄は残す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => jsonResponse({ message: "メールアドレスの形式が正しくありません" }, 400)));
    const { result } = renderHook(() => useForgotPassword());

    act(() => {
      result.current.setEmail("user@example.com");
    });
    await act(async () => {
      await result.current.handleRequestReset(event);
    });

    expect(result.current.error).toBe("メールアドレスの形式が正しくありません");
    expect(result.current.message).toBe("");
    expect(result.current.email).toBe("user@example.com");
    expect(result.current.loading).toBe(false);
  });

  it("失敗時にメッセージが無ければ既定のエラーを出す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => jsonResponse({}, 500)));
    const { result } = renderHook(() => useForgotPassword());

    await act(async () => {
      await result.current.handleRequestReset(event);
    });

    expect(result.current.error).toBe("送信に失敗しました");
  });

  it("送信中は loading が true になる", async () => {
    let resolveFetch: (value: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; })));
    const { result } = renderHook(() => useForgotPassword());

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.handleRequestReset(event);
    });
    expect(result.current.loading).toBe(true);

    await act(async () => {
      resolveFetch(jsonResponse({ message: "ok" }));
      await pending;
    });
    expect(result.current.loading).toBe(false);
  });
});
