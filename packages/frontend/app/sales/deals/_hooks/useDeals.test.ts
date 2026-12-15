import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useDeals } from "./useDeals";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

// REQ-038: 一覧の担当者の既定値を確かめるため、ログイン中のユーザーを置く。このテストはシステム管理者(既定値は空)として動かす
const mockUsePermissionContext = vi.fn();
vi.mock("../../../_shared/app/permission-context", () => ({
  usePermissionContext: () => mockUsePermissionContext(),
}));
beforeEach(() => {
  mockUsePermissionContext.mockReturnValue({ user: { id: "admin-1", employeeNumber: "A001", roleId: "admin" } });
});

// BUG-032: 会社設定の「一覧のページ分割」が ON の時は、page・limit を付けて取得し、{data, pagination} を展開する

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDeals(ページ分割 BUG-032)", () => {
  it("page・limit を付けて取得し、件数とページ数を持つ。ページを変えるとそのページを取得する", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.startsWith("/api/sales-deals/tasks")) return json([]);
      if (url.startsWith("/api/sales-deals")) {
        return json({ data: [{ id: "DL0001", title: "商談" }], pagination: { page: 1, limit: 50, total: 120, totalPages: 3 } });
      }
      return json([]);
    });
    vi.stubGlobal("fetch", fetchSpy);

    const { result } = renderHook(() => useDeals(true));
    await waitFor(() => expect(result.current.total).toBe(120));
    expect(result.current.totalPages).toBe(3);
    expect(result.current.rows).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledWith("/api/sales-deals?page=1&limit=50", expect.anything());

    act(() => result.current.setPage(2));
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith("/api/sales-deals?page=2&limit=50", expect.anything()),
    );
  });
});

// REQ-038: 商談担当者(ownerEmployeeNumber)の既定値。一般ユーザーは自分の社員番号、システム管理者は空(全員)
describe("useDeals: REQ-038 商談担当者の既定値と絞り込み", () => {
  const dealListUrls = (spy: ReturnType<typeof vi.fn>) =>
    spy.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/sales-deals?"));

  function stubDealList() {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.startsWith("/api/sales-deals?")) {
        return json({ data: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 1 } });
      }
      return json([]);
    });
    vi.stubGlobal("fetch", fetchSpy);
    return fetchSpy;
  }

  it("一般ユーザー: 最初の一覧の依頼から自分の社員番号で絞り込む(絞らない依頼はしない)", async () => {
    mockUsePermissionContext.mockReturnValue({ user: { id: "u1", employeeNumber: "E001", roleId: "user" } });
    const fetchSpy = stubDealList();
    const { result } = renderHook(() => useDeals(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(dealListUrls(fetchSpy).length).toBeGreaterThan(0));
    const urls = dealListUrls(fetchSpy);
    expect(urls[0]).toContain("ownerEmployeeNumber=E001");
    expect(urls.every((u) => u.includes("ownerEmployeeNumber=E001"))).toBe(true);
    expect(result.current.draft.ownerEmployeeNumber).toBe("E001");
  });

  it("一般ユーザー: 条件をクリアしても自分に戻り、商談担当者の × で外すと全員になる", async () => {
    mockUsePermissionContext.mockReturnValue({ user: { id: "u1", employeeNumber: "E001", roleId: "user" } });
    const fetchSpy = stubDealList();
    const { result } = renderHook(() => useDeals(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(dealListUrls(fetchSpy).length).toBeGreaterThan(0));

    act(() => result.current.changeDraft("keyword", "見積"));
    await waitFor(() => expect(dealListUrls(fetchSpy).at(-1)).toContain("keyword="));

    // 条件をクリア: 担当者は自分に戻る(画面に出す値も自分)。同じ条件の依頼は SWR の重複防止で送らないため、値で確かめる
    act(() => result.current.handleClear());
    await waitFor(() => expect(result.current.draft.keyword).toBe(""));
    expect(result.current.draft.ownerEmployeeNumber).toBe("E001");

    // 商談担当者の × で外すと、担当者の条件は付かない(全員)
    act(() => result.current.changeDraft("ownerEmployeeNumber", ""));
    await waitFor(() => expect(dealListUrls(fetchSpy).at(-1)).not.toContain("ownerEmployeeNumber"));
  });

  it("商談担当者で別の社員を選ぶと、その社員番号で ownerEmployeeNumber を付けて取得する", async () => {
    mockUsePermissionContext.mockReturnValue({ user: { id: "u1", employeeNumber: "E001", roleId: "user" } });
    const fetchSpy = stubDealList();
    const { result } = renderHook(() => useDeals(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(dealListUrls(fetchSpy).length).toBeGreaterThan(0));

    act(() => result.current.changeDraft("ownerEmployeeNumber", "EMP009"));
    await waitFor(() => expect(dealListUrls(fetchSpy).at(-1)).toContain("ownerEmployeeNumber=EMP009"));
  });

  it("システム管理者: 最初は担当者で絞らず、条件をクリアしても空のまま", async () => {
    mockUsePermissionContext.mockReturnValue({ user: { id: "a1", employeeNumber: "A001", roleId: "admin" } });
    const fetchSpy = stubDealList();
    const { result } = renderHook(() => useDeals(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(dealListUrls(fetchSpy).length).toBeGreaterThan(0));
    expect(dealListUrls(fetchSpy).some((u) => u.includes("ownerEmployeeNumber"))).toBe(false);

    act(() => result.current.changeDraft("keyword", "見積"));
    await waitFor(() => expect(dealListUrls(fetchSpy).at(-1)).toContain("keyword="));
    act(() => result.current.handleClear());
    await waitFor(() => expect(result.current.draft.keyword).toBe(""));
    expect(result.current.draft.ownerEmployeeNumber).toBe("");
    expect(dealListUrls(fetchSpy).every((u) => !u.includes("ownerEmployeeNumber"))).toBe(true);
  });
});

// REQ-038: 次回までのタスクも、商談担当者(商談の担当者)で絞り込む。一覧と同じ既定値・× の扱い
describe("useDeals: REQ-038 次回までのタスクの商談担当者", () => {
  const taskUrls = (spy: ReturnType<typeof vi.fn>) =>
    spy.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/sales-deals/tasks"));

  function stubAll() {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.startsWith("/api/sales-deals?")) {
        return json({ data: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 1 } });
      }
      return json([]);
    });
    vi.stubGlobal("fetch", fetchSpy);
    return fetchSpy;
  }

  it("一般ユーザー: 最初のタスクの依頼から自分の社員番号で絞り込み、担当者が決まるまでは依頼しない", async () => {
    mockUsePermissionContext.mockReturnValue({ user: null });
    const fetchSpy = stubAll();
    const { result, rerender } = renderHook(() => useDeals(true), { wrapper: SwrTestWrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(taskUrls(fetchSpy)).toHaveLength(0);

    mockUsePermissionContext.mockReturnValue({ user: { id: "u1", employeeNumber: "E001", roleId: "user" } });
    rerender();
    await waitFor(() => expect(taskUrls(fetchSpy).length).toBeGreaterThan(0));
    expect(taskUrls(fetchSpy)[0]).toBe("/api/sales-deals/tasks?ownerEmployeeNumber=E001");
    expect(taskUrls(fetchSpy).every((u) => u.includes("ownerEmployeeNumber=E001"))).toBe(true);
    expect(result.current.draft.ownerEmployeeNumber).toBe("E001");
  });

  it("一般ユーザー: 条件をクリアすると自分に戻り、商談担当者の × で外すと付かなくなる", async () => {
    mockUsePermissionContext.mockReturnValue({ user: { id: "u1", employeeNumber: "E001", roleId: "user" } });
    const fetchSpy = stubAll();
    const { result } = renderHook(() => useDeals(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(taskUrls(fetchSpy).length).toBeGreaterThan(0));

    act(() => result.current.changeDraft("keyword", "見積"));
    await waitFor(() => expect(result.current.draft.keyword).toBe("見積"));
    act(() => result.current.changeDraft("ownerEmployeeNumber", ""));
    await waitFor(() => expect(taskUrls(fetchSpy).at(-1)).toBe("/api/sales-deals/tasks"));

    act(() => result.current.handleClear());
    await waitFor(() => expect(result.current.draft.keyword).toBe(""));
    // 条件は自分に戻る(同じ条件の依頼は SWR の重複防止で送らないため、依頼の内容ではなく画面の値で確かめる)
    expect(result.current.draft.ownerEmployeeNumber).toBe("E001");
  });

  it("商談担当者で別の社員を選ぶと、その社員番号で絞り込む", async () => {
    mockUsePermissionContext.mockReturnValue({ user: { id: "u1", employeeNumber: "E001", roleId: "user" } });
    const fetchSpy = stubAll();
    const { result } = renderHook(() => useDeals(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(taskUrls(fetchSpy).length).toBeGreaterThan(0));

    act(() => result.current.changeDraft("ownerEmployeeNumber", "EMP009"));
    await waitFor(() => expect(taskUrls(fetchSpy).at(-1)).toBe("/api/sales-deals/tasks?ownerEmployeeNumber=EMP009"));
  });

  it("システム管理者: 担当者で絞らない(既定値は空)", async () => {
    const fetchSpy = stubAll();
    const { result } = renderHook(() => useDeals(true), { wrapper: SwrTestWrapper });
    await waitFor(() => expect(taskUrls(fetchSpy).length).toBeGreaterThan(0));
    expect(taskUrls(fetchSpy).every((u) => !u.includes("ownerEmployeeNumber"))).toBe(true);

    act(() => result.current.changeDraft("keyword", "見積"));
    await waitFor(() => expect(result.current.draft.keyword).toBe("見積"));
    act(() => result.current.handleClear());
    await waitFor(() => expect(result.current.draft.keyword).toBe(""));
    expect(taskUrls(fetchSpy).every((u) => !u.includes("ownerEmployeeNumber"))).toBe(true);
  });
});
