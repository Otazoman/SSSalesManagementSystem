import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { SwrProvider } from "../data/swr-provider";
import { isPublicPagePath } from "./public-paths";

let currentPathname = "/dashboard";
vi.mock("next/navigation", () => ({
  usePathname: () => currentPathname,
}));

import { useAuthAndMenu } from "./use-auth-and-menu";

// layout と同じく、認証画面かどうかで SWR のキャッシュを分ける(画面を移ると scope が変わり、キャッシュは空になる)
function ScopedWrapper({ children }: { children: ReactNode }) {
  return <SwrProvider scope={isPublicPagePath(currentPathname) ? "auth" : "app"}>{children}</SwrProvider>;
}

function profileBody(id: string, name: string) {
  return {
    id,
    name,
    employeeNumber: "E-1",
    roleId: "general_user",
    deptName: "営業部",
    companyName: "テスト会社",
    permissions: ["sales_orders:menu"],
    departments: [],
  };
}

const screensBody = [
  { name: "受注", path: "/sales/orders", resource: "sales_orders", category: "daily_work" },
];

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

// 応答を保留にできる fetch。hold = true の間は release() するまで応答しない
let holdResponses = false;
let releases: Array<() => void> = [];
let currentProfile = profileBody("U-A", "前のユーザー");

function setupFetch() {
  const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (holdResponses) {
      await new Promise<void>((resolve) => releases.push(resolve));
    }
    if (url.includes("/api/auth/profile")) return jsonResponse(currentProfile);
    return jsonResponse(screensBody);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

// 保留中の応答をすべて返す
async function releaseHeld() {
  await act(async () => {
    const pending = releases;
    releases = [];
    pending.forEach((r) => r());
  });
}

beforeEach(() => {
  holdResponses = false;
  releases = [];
  currentProfile = profileBody("U-A", "前のユーザー");
  currentPathname = "/dashboard";
  setupFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useAuthAndMenu", () => {
  it("認証画面に移ったら、前のユーザーとメニューを捨てる", async () => {
    const { result, rerender } = renderHook(({ isAuthPage }) => useAuthAndMenu(isAuthPage), {
      initialProps: { isAuthPage: false },
      wrapper: ScopedWrapper,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user?.id).toBe("U-A");
    expect(result.current.menuSections.some((s) => s.items.length > 0)).toBe(true);
    expect(result.current.flatScreens.length).toBeGreaterThan(0);

    currentPathname = "/login";
    rerender({ isAuthPage: true });

    expect(result.current.user).toBeNull();
    expect(result.current.menuSections).toEqual([]);
    expect(result.current.flatScreens).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it("ログアウト→ログイン後の最初の画面では、新しいユーザーの取得が終わるまで loading が true に戻る", async () => {
    const { result, rerender } = renderHook(({ isAuthPage }) => useAuthAndMenu(isAuthPage), {
      initialProps: { isAuthPage: false },
      wrapper: ScopedWrapper,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user?.id).toBe("U-A");

    // ログアウト → ログイン画面
    currentPathname = "/login";
    rerender({ isAuthPage: true });
    expect(result.current.user).toBeNull();

    // ログイン後の画面(新しいユーザー B の応答は保留)。
    // 認証画面を経由しているため、前の人のキャッシュは SwrProvider の scope が変わった時点で空になっている
    currentProfile = profileBody("U-B", "次のユーザー");
    holdResponses = true;
    currentPathname = "/dashboard";
    rerender({ isAuthPage: false });

    // 前の人のメニューは出さず、確認中のまま
    expect(result.current.loading).toBe(true);
    expect(result.current.user).toBeNull();
    expect(result.current.menuSections).toEqual([]);
    expect(result.current.flatScreens).toEqual([]);

    await releaseHeld();

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user?.id).toBe("U-B");
    expect(result.current.flatScreens.length).toBeGreaterThan(0);
  });

  it("非認証画面どうしの移動では loading を true に戻さない", async () => {
    const fetchSpy = vi.mocked(globalThis.fetch);
    const { result, rerender } = renderHook(({ isAuthPage }) => useAuthAndMenu(isAuthPage), {
      initialProps: { isAuthPage: false },
      wrapper: ScopedWrapper,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user?.id).toBe("U-A");

    // 別の画面へ移る(30秒を過ぎた後。応答は保留したまま。取り直しが実際に起きることも確かめる)
    const readAt = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(readAt + 31_000);
    holdResponses = true;
    currentPathname = "/sales/orders";
    rerender({ isAuthPage: false });
    nowSpy.mockRestore();

    // 画面は移っても、loading は false のまま・前のユーザーの情報は残す(画面が点滅しない)
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(result.current.loading).toBe(false);
    expect(result.current.user?.id).toBe("U-A");
    expect(result.current.flatScreens.length).toBeGreaterThan(0);

    await releaseHeld();
    await waitFor(() => expect(result.current.user?.id).toBe("U-A"));
    expect(result.current.loading).toBe(false);
  });
});

// 初回のパスワードの変更が済んでいない時は、メニューを組まず変更の画面へ移す
describe("初回のパスワードの変更が必要な時", () => {
  function stubLocation() {
    const location = { pathname: "/dashboard", origin: "http://localhost:8788", href: "http://localhost:8788/dashboard" };
    vi.stubGlobal("location", location);
    return location;
  }

  it("プロフィールの印が立っていれば、メニューを組まず変更の画面へ移す", async () => {
    const location = stubLocation();
    currentProfile = Object.assign(profileBody("U-A", "前のユーザー"), { mustChangePassword: true });

    const { result } = renderHook(() => useAuthAndMenu(false), { wrapper: ScopedWrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.user).toBeNull();
    expect(result.current.flatScreens).toEqual([]);
    expect(location.href).toBe("http://localhost:8788/force-password-change");
  });

  it("画面の一覧がサーバーに止められた(403・PASSWORD_CHANGE_REQUIRED)時も、エラーにせず変更の画面へ移す", async () => {
    const location = stubLocation();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/api/auth/profile")) return jsonResponse(profileBody("U-A", "前のユーザー"));
        return new Response(
          JSON.stringify({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "初回のパスワードの変更が必要です" }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const { result } = renderHook(() => useAuthAndMenu(false), { wrapper: ScopedWrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(location.href).toBe("http://localhost:8788/force-password-change");
    expect(result.current.user).toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

// 30秒以内に画面を移った時は、プロフィール・画面一覧を読み直さない
describe("画面の移動と読み直しの鮮度", () => {
  it("30秒以内に画面を移っても、読み直さない", async () => {
    const fetchSpy = vi.mocked(globalThis.fetch);
    const { result, rerender } = renderHook(({ isAuthPage }) => useAuthAndMenu(isAuthPage), {
      initialProps: { isAuthPage: false },
      wrapper: ScopedWrapper,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5_000);
    currentPathname = "/sales/orders";
    rerender({ isAuthPage: false });
    nowSpy.mockRestore();

    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.current.user?.id).toBe("U-A");
  });
});

// プロフィールが401(未ログイン)の時は、ログイン画面へ移す(以前と同じ)
describe("未ログインの時", () => {
  it("プロフィールが401なら、ログイン画面へ移し、メニューを組まない", async () => {
    const location = { pathname: "/dashboard", origin: "http://localhost:8788", href: "http://localhost:8788/dashboard" };
    vi.stubGlobal("location", location);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/api/auth/profile")) {
          return new Response(JSON.stringify({ success: false, message: "ログインが必要です" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        return jsonResponse(screensBody);
      }),
    );

    const { result } = renderHook(() => useAuthAndMenu(false), { wrapper: ScopedWrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(location.href).toBe("/login");
    expect(result.current.user).toBeNull();
    expect(result.current.flatScreens).toEqual([]);
  });
});
