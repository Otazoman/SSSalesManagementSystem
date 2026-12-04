import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { clearSharedApiCache } from "../hooks/use-api-fetch";

let currentPathname = "/dashboard";
vi.mock("next/navigation", () => ({
  usePathname: () => currentPathname,
}));

import { useAuthAndMenu } from "./use-auth-and-menu";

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
  clearSharedApiCache();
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
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user?.id).toBe("U-A");

    // ログアウト → ログイン画面
    currentPathname = "/login";
    rerender({ isAuthPage: true });
    expect(result.current.user).toBeNull();

    // ログイン後の画面(新しいユーザー B の応答は保留)。
    // 実際のログイン(login/_hooks/useAuth.ts の goAfterLogin)は共有キャッシュを破棄してから移動する
    clearSharedApiCache();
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
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user?.id).toBe("U-A");

    // 別の画面へ移る(キャッシュを外して応答は保留したまま。取り直しが実際に起きることも確かめる)
    clearSharedApiCache();
    holdResponses = true;
    currentPathname = "/sales/orders";
    rerender({ isAuthPage: false });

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

    const { result } = renderHook(() => useAuthAndMenu(false));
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

    const { result } = renderHook(() => useAuthAndMenu(false));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(location.href).toBe("http://localhost:8788/force-password-change");
    expect(result.current.user).toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
