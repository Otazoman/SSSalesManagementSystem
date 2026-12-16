import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import type { SalesAnalyticsResponse } from "shared/analytics/sales";
import { resetChartVisibilityForTest } from "../_shared/use-chart-visibility";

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
      count: 3,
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
    count: 3,
    cost: 375,
    grossProfit: 195,
    grossMargin: 0.342,
    costUnknownSales: 0,
    costUnknownCount: 0,
    previousNetSales: null,
    changeRate: null,
  },
};

// 取引先と品目は候補検索で選ぶ(入力して、候補から選ぶ。全件は読まない)
async function pickPartnerAndItem() {
  await userEvent.type(screen.getByRole("combobox", { name: "取引先(任意)" }), "P");
  await userEvent.click(await screen.findByRole("option", { name: /得意先A/ }));
  await userEvent.type(screen.getByRole("combobox", { name: "品目(任意)" }), "ITEM");
  await userEvent.click(await screen.findByRole("option", { name: /品目A/ }));
}

function mockFetch(options: { fiscalStartMonth?: string; analytics?: () => Response } = {}) {
  const spy = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.startsWith("/api/company-settings")) return jsonResponse({ fiscal_year_start_month: options.fiscalStartMonth ?? "4" });
    // 取引先は区分ごとに取得するため、CUSTOMER の問い合わせにだけ得意先を返す
    if (u.startsWith("/api/partners")) {
      const isCustomer = (new URL(u, "http://localhost").searchParams.get("types")?.split(",") ?? []).includes("CUSTOMER");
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
  window.localStorage.clear();
  resetChartVisibilityForTest();
  mockUsePagePermissions.mockReturnValue({ canRead: true, loading: false });
  // 今日を 2026-12-04(日本時間)にそろえる(日付の計算を確かめるため)
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T03:00:00Z"));
});

afterEach(() => {
  window.localStorage.clear();
  resetChartVisibilityForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("売上・粗利の分析の画面", () => {
  it("権限が無ければ、集計の画面を出さずに案内を出す", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, loading: false });
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "集計" })).toBeNull();
  });

  it("初期表示は会社設定の年度の開始月(4月)の今年度の期間", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    expect((screen.getByLabelText("終了日") as HTMLInputElement).value).toBe("2027-03-31");
  });

  it("年度の開始月が 1 月の会社では、今年度は 2026-01-01 から 2026-12-31", async () => {
    mockFetch({ fiscalStartMonth: "1" });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-01-01"));
    expect((screen.getByLabelText("終了日") as HTMLInputElement).value).toBe("2026-12-31");
  });

  it("プリセット(前年度・今月・前月)で期間を入れる", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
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
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.change(screen.getByLabelText("集計の単位"), { target: { value: "partner" } });
    fireEvent.change(screen.getByLabelText("開始日"), { target: { value: "2026-04-01" } });
    fireEvent.change(screen.getByLabelText("終了日"), { target: { value: "2026-06-30" } });
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    // 結果の表と棒グラフに取引先名が出る(候補の一覧は読まないので、名前は結果の中だけにある)
    await waitFor(() => expect(screen.getAllByText("得意先A").length).toBeGreaterThan(0));
    const [url] = analyticsCalls(spy);
    const params = new URL(url, "http://localhost").searchParams;
    expect(params.get("from")).toBe("2026-04-01");
    expect(params.get("to")).toBe("2026-06-30");
    expect(params.get("groupBy")).toBe("partner");
    expect(params.get("compare")).toBe("false");
    expect(params.has("partnerId")).toBe(false);

    const table = screen.getByRole("table");
    expect(table.textContent).toContain("純売上");
    expect(table.textContent).toContain("件数");
    expect(table.textContent).toContain("合計");
    expect(table.textContent).toContain("34.2%");
    expect(table.textContent).toContain("570");
  });

  it("前年と比べる・取引先・品目を指定すると、その条件で API を呼ぶ", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(0));
    await pickPartnerAndItem();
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
    render(<Page />, { wrapper: SwrTestWrapper });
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
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    expect(await screen.findByText("期間が不正です")).toBeTruthy();
  });

  it("条件をクリアで、期間(今年度)・月別・取引先と品目・前年比較を初期値に戻し、結果を消す", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "前年度" }));
    fireEvent.change(screen.getByLabelText("集計の単位"), { target: { value: "partner" } });
    await pickPartnerAndItem();
    fireEvent.click(screen.getByLabelText("前年と比べる"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));

    expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01");
    expect((screen.getByLabelText("終了日") as HTMLInputElement).value).toBe("2027-03-31");
    expect((screen.getByLabelText("集計の単位") as HTMLSelectElement).value).toBe("month");
    expect((screen.getByLabelText("取引先(任意)") as HTMLSelectElement).value).toBe("");
    expect((screen.getByLabelText("品目(任意)") as HTMLSelectElement).value).toBe("");
    expect((screen.getByLabelText("前年と比べる") as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("グラフを表示するを外すと、再集計せずに純売上の棒グラフだけが消え、表は残る。条件をクリアしても設定は変わらない", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    await screen.findByRole("img", { name: /取引先別の純売上の棒グラフ/ });
    const callsBefore = analyticsCalls(spy).length;

    fireEvent.click(screen.getByLabelText("グラフを表示する"));
    expect(screen.queryByRole("img", { name: /棒グラフ/ })).toBeNull();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(analyticsCalls(spy)).toHaveLength(callsBefore);

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect((screen.getByLabelText("グラフを表示する") as HTMLInputElement).checked).toBe(false);
    expect(window.localStorage.getItem("analytics.showChart")).toBe("false");
  });

  it("条件をクリアは、表示中のエラーも消す", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.change(screen.getByLabelText("開始日"), { target: { value: "2026-07-01" } });
    fireEvent.change(screen.getByLabelText("終了日"), { target: { value: "2026-06-30" } });
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    expect(await screen.findByText("開始日は終了日以前にしてください")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect(screen.queryByText("開始日は終了日以前にしてください")).toBeNull();
  });

  it("CSV ダウンロードは、集計の前と、結果が 0 件の時は押せない", async () => {
    mockFetch({ analytics: () => jsonResponse({ ...RESULT, rows: [], totals: { ...RESULT.totals, netSales: 0 } }) });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    expect((screen.getByRole("button", { name: "CSV ダウンロード" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    expect(await screen.findByText("該当する売上はありません。")).toBeTruthy();
    expect((screen.getByRole("button", { name: "CSV ダウンロード" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("結果が 1 件以上あれば CSV ダウンロードを押せる", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());
    expect((screen.getByRole("button", { name: "CSV ダウンロード" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("結果の上に純売上の棒グラフを出す(前年と比べる時は前年の棒も出す)", async () => {
    mockFetch({
      analytics: () =>
        jsonResponse({
          ...RESULT,
          compare: true,
          previousFrom: "2025-04-01",
          previousTo: "2025-06-30",
          rows: [{ ...RESULT.rows[0], previousNetSales: 400, changeRate: 0.425 }],
        }),
    });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.click(screen.getByLabelText("前年と比べる"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    const chart = await screen.findByRole("img", { name: /取引先別の純売上の棒グラフ\(前年と比較\)/ });
    expect(chart.querySelectorAll("rect")).toHaveLength(2);
    // 凡例(棒の説明)と表の見出しの両方に出る
    expect(screen.getAllByText("前年の純売上").length).toBeGreaterThan(1);
  });

  it("月別以外で 20 件を超えたら、純売上の大きい順の上位 20 件だけを描き、その旨を出す", async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      ...RESULT.rows[0],
      key: `P-${i}`,
      name: `得意先${i}`,
      netSales: i * 10,
    }));
    mockFetch({ analytics: () => jsonResponse({ ...RESULT, rows: many }) });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect((screen.getByLabelText("開始日") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    const chart = await screen.findByRole("img", { name: /取引先別の純売上の棒グラフ/ });
    expect(chart.querySelectorAll("rect")).toHaveLength(20);
    expect(screen.getByText(/上位 20 件を表示しています\(全 25 件/)).toBeTruthy();
    // 表は全件のまま
    expect(screen.getByRole("table").textContent).toContain("得意先0");
  });
});
