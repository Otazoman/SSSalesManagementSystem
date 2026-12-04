import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { SalesAnalyticsResponse } from "shared/analytics/sales";
import { clearSharedApiCache } from "../../_shared/hooks/use-api-fetch";

const mockUsePagePermissions = vi.fn();
vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => mockUsePagePermissions(),
}));

function importPage() {
  return import("./page").then((mod) => mod.default);
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const RESULT: SalesAnalyticsResponse = {
  groupBy: "partner",
  from: "2026-04-01",
  to: "2026-06-30",
  compare: false,
  previousFrom: null,
  previousTo: null,
  rows: [
    {
      key: "P-1",
      name: "得意先A",
      sales: 800,
      returns: -200,
      discounts: 0,
      corrections: -30,
      netSales: 570,
      cost: 375,
      grossProfit: 195,
      grossMargin: 0.342,
      costUnknownSales: 0,
      costUnknownCount: 0,
      previousNetSales: null,
      changeRate: null,
    },
  ],
  totals: {
    sales: 800,
    returns: -200,
    discounts: 0,
    corrections: -30,
    netSales: 570,
    cost: 375,
    grossProfit: 195,
    grossMargin: 0.342,
    costUnknownSales: 0,
    costUnknownCount: 0,
    previousNetSales: null,
    changeRate: null,
  },
};

function mockFetch(options: { fiscalStartMonth?: string; analytics?: () => Response } = {}) {
  const spy = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.startsWith("/api/company-settings")) return jsonResponse({ fiscal_year_start_month: options.fiscalStartMonth ?? "4" });
    // 取引先は区分ごとに取得するため、CUSTOMER の問い合わせにだけ得意先を返す
    if (u.startsWith("/api/partners")) {
      const isCustomer = new URL(u, "http://localhost").searchParams.getAll("type").includes("CUSTOMER");
      return jsonResponse(isCustomer ? [{ id: "P-1", name: "得意先A", status: "active" }] : []);
    }
    if (u.startsWith("/api/products")) return jsonResponse([{ id: "ITEM-A", name: "品目A" }]);
    if (u.startsWith("/api/analytics/sales")) return options.analytics ? options.analytics() : jsonResponse(RESULT);
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

const analyticsCalls = (spy: ReturnType<typeof mockFetch>) =>
  spy.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/analytics/sales"));

beforeEach(() => {
  clearSharedApiCache();
  mockUsePagePermissions.mockReturnValue({ canRead: true, loading: false });
  // 今日を 2026-12-04(日本時間)にそろえる(日付の計算を確かめるため)
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T03:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("売上・粗利の分析の画面", () => {
  it("権限が無ければ、集計の画面を出さずに案内を出す", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, loading: false });
    mockFetch();
    const Page = await importPage();
    render(<Page />);
    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "集計" })).toBeNull();
  });

  it("初期表示は会社設定の年度の開始月(4月)の今年度の期間", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    expect((screen.getByLabelText("終了日") as HTMLInputElement).value).toBe("2027-03-31");
  });

  it("年度の開始月が 1 月の会社では、今年度は 2026-01-01 から 2026-12-31", async () => {
    mockFetch({ fiscalStartMonth: "1" });
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-01-01"));
    expect((screen.getByLabelText("終了日") as HTMLInputElement).value).toBe("2026-12-31");
  });

  it("プリセット(前年度・今月・前月)で期間を入れる", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));

    fireEvent.click(screen.getByRole("button", { name: "前年度" }));
    expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2025-04-01");
    expect((screen.getByLabelText("終了日") as HTMLInputElement).value).toBe("2026-03-31");

    fireEvent.click(screen.getByRole("button", { name: "今月" }));
    expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-12-01");
    expect((screen.getByLabelText("終了日") as HTMLInputElement).value).toBe("2026-12-31");

    fireEvent.click(screen.getByRole("button", { name: "前月" }));
    expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-11-01");
    expect((screen.getByLabelText("終了日") as HTMLInputElement).value).toBe("2026-11-30");
  });

  it("集計ボタンで条件を付けて API を呼び、結果の表(名称・合計・粗利)を出す", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.change(screen.getByLabelText("集計の単位"), { target: { value: "partner" } });
    fireEvent.change(screen.getByLabelText("開始日"), { target: { value: "2026-04-01" } });
    fireEvent.change(screen.getByLabelText("終了日"), { target: { value: "2026-06-30" } });
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    await waitFor(() => expect(screen.getByText("得意先A")).toBeTruthy());
    const [url] = analyticsCalls(spy);
    const params = new URL(url, "http://localhost").searchParams;
    expect(params.get("from")).toBe("2026-04-01");
    expect(params.get("to")).toBe("2026-06-30");
    expect(params.get("groupBy")).toBe("partner");
    expect(params.get("compare")).toBe("false");
    expect(params.has("partnerId")).toBe(false);

    const table = screen.getByRole("table");
    expect(table.textContent).toContain("純売上");
    expect(table.textContent).toContain("合計");
    expect(table.textContent).toContain("34.2%");
    expect(table.textContent).toContain("570");
  });

  it("前年と比べる・取引先・品目を指定すると、その条件で API を呼ぶ", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getByRole("option", { name: "得意先A" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("取引先(任意)"), { target: { value: "P-1" } });
    fireEvent.change(screen.getByLabelText("品目(任意)"), { target: { value: "ITEM-A" } });
    fireEvent.click(screen.getByLabelText("前年と比べる"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    await waitFor(() => expect(analyticsCalls(spy).length).toBe(1));
    const params = new URL(analyticsCalls(spy)[0], "http://localhost").searchParams;
    expect(params.get("partnerId")).toBe("P-1");
    expect(params.get("itemId")).toBe("ITEM-A");
    expect(params.get("compare")).toBe("true");
  });

  it("開始日が終了日より後なら、API を呼ばずにエラーを出す", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.change(screen.getByLabelText("開始日"), { target: { value: "2026-07-01" } });
    fireEvent.change(screen.getByLabelText("終了日"), { target: { value: "2026-06-30" } });
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    expect(await screen.findByText("開始日は終了日以前にしてください")).toBeTruthy();
    expect(analyticsCalls(spy)).toHaveLength(0);
  });

  it("API が失敗したら、そのメッセージを出す", async () => {
    mockFetch({
      analytics: () => jsonResponse({ success: false, message: "期間が不正です" }, 400),
    });
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    expect(await screen.findByText("期間が不正です")).toBeTruthy();
  });
});
