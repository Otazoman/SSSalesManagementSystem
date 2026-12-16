// TSK-019: useUserProfile のテスト(プロフィール取得・通知設定/OTP設定の反映・所属の取り出し・読み込み完了の判定)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { renderHook, waitFor } from "@testing-library/react";
import { useUserProfile } from "./useUserProfile";
import { resetMasterRowBatchForTests } from "../../_shared/hooks/master-row-batch";

// ログイン中のユーザー(従業員番号 E001)を権限の文脈から渡す
const mockUsePermissionContext = vi.fn();
vi.mock("../../_shared/app/permission-context", () => ({
  usePermissionContext: () => mockUsePermissionContext(),
}));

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
  mockUsePermissionContext.mockReturnValue({ user: { id: "user-1", employeeNumber: "E001" } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetMasterRowBatchForTests();
});

describe("useUserProfile: プロフィールの取得", () => {
  it("/api/auth/profile の内容を反映し、自分の1件から所属を取り出して読み込みを終える", async () => {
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
      return jsonResponse([{ id: "user-1", employeeNumber: "E001", relations: myRelations }]);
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

    // 一覧(全件)は読まず、自分の従業員番号で1件だけ読む
    const urls = spy.mock.calls.map((c) => String(c[0]));
    expect(urls).toContain("/api/users/by-ids?ids=E001");
    expect(urls.some((url) => url.startsWith("/api/users?"))).toBe(false);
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

  it("読んだ行の ID が自分と違う場合は所属を空のままにして読み込みを終える", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/profile") return jsonResponse({ id: "user-1" });
      return jsonResponse([{ id: "user-2", employeeNumber: "E001", relations: myRelations }]);
    }));

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.userRelations).toEqual([]);
  });

  it("プロフィール取得が失敗したら所属は取りに行かず、読み込みを終える", async () => {
    const spy = vi.fn(async () => jsonResponse({ message: "unauthorized" }, 401));
    vi.stubGlobal("fetch", spy);

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.userId).toBe("");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("プロフィールのIDが空のときは所属を取りに行かず、読み込みを終える", async () => {
    const spy = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal("fetch", spy);

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.current.userRelations).toEqual([]);
  });

  it("所属の取得が失敗しても読み込みは終わり、所属は空になる", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/profile") return jsonResponse({ id: "user-1" });
      throw new TypeError("network down");
    }));

    const { result } = renderHook(() => useUserProfile(), { wrapper: SwrTestWrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.userRelations).toEqual([]);
  });
});
