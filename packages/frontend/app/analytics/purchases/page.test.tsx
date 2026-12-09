import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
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

const TOTALS_BASE = { purchase: 800, returns: 0, discounts: 0, corrections: 0, netAmount: 800, netQuantity: 10, count: 2, previousNetAmount: null, changeRate: null };
const RESULT = {
  groupBy: "partner",
  from: "2026-04-01",
  to: "2026-06-30",
  compare: false,
  previousFrom: null,
  previousTo: null,
  rows: [{ key: "P-1", name: "仕入先A", ...TOTALS_BASE }],
  totals: TOTALS_BASE,
};

function mockFetch(options: { analytics?: () => Response } = {}) {
  const spy = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.startsWith("/api/company-settings")) return jsonResponse({ fiscal_year_start_month: "4" });
    if (u.startsWith("/api/partners")) {
      const types = new URL(u, "http://localhost").searchParams.getAll("type");
      return jsonResponse(types.includes("SUPPLIER") ? [{ id: "P-1", name: "仕入先A", status: "active" }] : []);
    }
    if (u.startsWith("/api/products")) return jsonResponse([{ id: "ITEM-A", name: "品目A" }]);
    if (u.startsWith("/api/analytics/purchases")) return options.analytics ? options.analytics() : jsonResponse(RESULT);
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

const analyticsCalls = (spy: ReturnType<typeof mockFetch>) =>
  spy.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/analytics/purchases"));

const startInput = () => screen.getByLabelText("開始日") as HTMLInputElement;
const endInput = () => screen.getByLabelText("終了日") as HTMLInputElement;
const csvButton = () => screen.getByRole("button", { name: "CSV ダウンロード" }) as HTMLButtonElement;

beforeEach(() => {
  clearSharedApiCache();
  mockUsePagePermissions.mockReturnValue({ canRead: true, loading: false });
  // 今日を 2026-12-04(日本時間)にそろえる(今年度の期間を決めるため)
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T03:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("仕入の分析の画面", () => {
  it("権限が無ければ、集計の画面を出さずに案内を出す", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, loading: false });
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "集計" })).toBeNull();
  });

  it("初期表示は会社設定の年度の開始月(4月)の今年度の期間で、CSV は押せない", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    expect(endInput().value).toBe("2027-03-31");
    expect(csvButton().disabled).toBe(true);
  });

  it("集計ボタンで、期間・単位・取引先・品目・前年比較の条件を付けて API を呼ぶ", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    await waitFor(() => expect(screen.getByRole("option", { name: "仕入先A" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("集計の単位"), { target: { value: "partner" } });
    fireEvent.change(screen.getByLabelText("取引先(任意)"), { target: { value: "P-1" } });
    fireEvent.change(screen.getByLabelText("品目(任意)"), { target: { value: "ITEM-A" } });
    fireEvent.click(screen.getByLabelText("前年と比べる"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());
    const params = new URL(analyticsCalls(spy)[0], "http://localhost").searchParams;
    expect(params.get("from")).toBe("2026-04-01");
    expect(params.get("to")).toBe("2027-03-31");
    expect(params.get("groupBy")).toBe("partner");
    expect(params.get("partnerId")).toBe("P-1");
    expect(params.get("itemId")).toBe("ITEM-A");
    expect(params.get("compare")).toBe("true");
    // 取引先の選択肢は SUPPLIER の区分で読む
    const partnerCall = spy.mock.calls.map((c) => String(c[0])).find((u) => u.startsWith("/api/partners"));
    expect(new URL(partnerCall!, "http://localhost").searchParams.getAll("type")).toContain("SUPPLIER");
  });

  it("結果の表と棒グラフを出し、CSV を押せるようになる", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    const chart = await screen.findByRole("img", { name: /取引先別の純仕入の棒グラフ/ });
    expect(chart.querySelectorAll("rect")).toHaveLength(1);
    expect(screen.getByRole("table").textContent).toContain("合計");
    expect(screen.getByRole("table").textContent).toContain("800");
    expect(csvButton().disabled).toBe(false);
  });

  it("結果が 0 件の時は案内を出し、CSV は押せない", async () => {
    mockFetch({ analytics: () => jsonResponse({ ...RESULT, rows: [], totals: { ...TOTALS_BASE, purchase: 0, netAmount: 0, netQuantity: 0, count: 0 } }) });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    expect(await screen.findByText("該当する仕入はありません。")).toBeTruthy();
    expect(csvButton().disabled).toBe(true);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("前年と比べると、前年の列と増減率の列を出す", async () => {
    mockFetch({
      analytics: () =>
        jsonResponse({
          ...RESULT,
          compare: true,
          previousFrom: "2025-04-01",
          previousTo: "2025-06-30",
          rows: [{ ...RESULT.rows[0], previousNetAmount: 400, changeRate: 1 }],
          totals: { ...TOTALS_BASE, previousNetAmount: 400, changeRate: 1 },
        }),
    });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    fireEvent.click(screen.getByLabelText("前年と比べる"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());
    expect(screen.getByRole("table").textContent).toContain("増減率");
    expect(screen.getByRole("table").textContent).toContain("+100.0%");
    expect(screen.getByRole("img", { name: /前年と比較/ })).toBeTruthy();
  });

  it("条件をクリアで、期間(今年度)・月別・取引先と品目・前年比較を初期値に戻し、結果を消す", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    await waitFor(() => expect(screen.getByRole("option", { name: "仕入先A" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "前年度" }));
    fireEvent.change(screen.getByLabelText("集計の単位"), { target: { value: "partner" } });
    fireEvent.change(screen.getByLabelText("取引先(任意)"), { target: { value: "P-1" } });
    fireEvent.change(screen.getByLabelText("品目(任意)"), { target: { value: "ITEM-A" } });
    fireEvent.click(screen.getByLabelText("前年と比べる"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));

    expect(startInput().value).toBe("2026-04-01");
    expect(endInput().value).toBe("2027-03-31");
    expect((screen.getByLabelText("集計の単位") as HTMLSelectElement).value).toBe("month");
    expect((screen.getByLabelText("取引先(任意)") as HTMLSelectElement).value).toBe("");
    expect((screen.getByLabelText("品目(任意)") as HTMLSelectElement).value).toBe("");
    expect((screen.getByLabelText("前年と比べる") as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole("table")).toBeNull();
    expect(csvButton().disabled).toBe(true);
  });

  it("開始日が終了日より後なら、API を呼ばずにエラーを出す", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    fireEvent.change(startInput(), { target: { value: "2026-07-01" } });
    fireEvent.change(endInput(), { target: { value: "2026-06-30" } });
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    expect(await screen.findByText("開始日は終了日以前にしてください")).toBeTruthy();
    expect(analyticsCalls(spy)).toHaveLength(0);
  });
});
