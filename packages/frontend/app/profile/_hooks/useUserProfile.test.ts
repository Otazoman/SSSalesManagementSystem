// TSK-019: useUserProfile のテスト(プロフィール取得・通知設定/OTP設定の反映・所属の取り出し・読み込み完了の判定)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { renderHook, waitFor } from "@testing-library/react";
import { useUserProfile } from "./useUserProfile";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const myRelations = [
  { departmentId: "dept-1", departmentName: "営業部", roleId: "role-1", roleName: "一般" },
];

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useUserProfile: プロフィールの取得", () => {
  it("/api/auth/profile の内容を反映し、一覧から自分の所属を取り出して読み込みを終える", async () => {
    const spy = vi.fn(async (url: string) => {
      if (url === "/api/auth/profile") {
        return jsonResponse({
          id: "user-1",
          slackUserId: "U012AB3CD",
          notificationChannel: "slack",
          loginOtpEnabled: true,
          loginOtpRequired: false,
        });
      }
      return jsonResponse([
        { id: "user-2", relations: [] },
        { id: "user-1", relations: myRelations },
      ]);
    });
    vi.stubGlobal("fetch", spy);

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.userId).toBe("user-1");
    expect(result.current.slackUserId).toBe("U012AB3CD");
    expect(result.current.notificationChannel).toBe("slack");
    expect(result.current.loginOtpEnabled).toBe(true);
    expect(result.current.loginOtpRequired).toBe(false);
    expect(result.current.userRelations).toEqual(myRelations);

    const usersCall = spy.mock.calls.find((c) => String(c[0]) === "/api/users?status=all");
    expect(usersCall).toBeDefined();
  });

  it("プロフィールに通知設定が無いときは email・Slack未設定・OTP無効として扱う", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/profile") return jsonResponse({ id: "user-1" });
      return jsonResponse([]);
    }));

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.notificationChannel).toBe("email");
    expect(result.current.slackUserId).toBeNull();
    expect(result.current.loginOtpEnabled).toBe(false);
    expect(result.current.loginOtpRequired).toBe(false);
    expect(result.current.userRelations).toEqual([]);
  });

  it("一覧に自分が無い場合は所属を空のままにして読み込みを終える", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/profile") return jsonResponse({ id: "user-1" });
      return jsonResponse([{ id: "user-2", relations: myRelations }]);
    }));

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.userRelations).toEqual([]);
  });

  it("プロフィール取得が失敗したら一覧は取りに行かず、読み込みを終える", async () => {
    const spy = vi.fn(async () => jsonResponse({ message: "unauthorized" }, 401));
    vi.stubGlobal("fetch", spy);

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.userId).toBe("");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("プロフィールのIDが空のときは一覧を取りに行かず、読み込みを終える", async () => {
    const spy = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal("fetch", spy);

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.current.userRelations).toEqual([]);
  });

  it("一覧の取得が失敗しても読み込みは終わり、所属は空になる", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/profile") return jsonResponse({ id: "user-1" });
      throw new TypeError("network down");
    }));

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.userRelations).toEqual([]);
  });
});
