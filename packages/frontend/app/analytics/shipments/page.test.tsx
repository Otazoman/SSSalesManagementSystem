import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { CHART_THEMES } from "../_shared/charts/chart-palette";
import { MOVEMENT_NOTE } from "../_shared/movement-note";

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

const TOTALS_BASE = { quantity: 25, count: 5, previousQuantity: null, changeRate: null };
const RESULT = {
  groupBy: "partner",
  from: "2026-04-01",
  to: "2026-06-30",
  compare: false,
  previousFrom: null,
  previousTo: null,
  rows: [{ key: "P-1", name: "得意先A", quantity: 18, count: 3, previousQuantity: null, changeRate: null }],
  totals: TOTALS_BASE,
};

// 取引先と品目は候補検索で選ぶ(入力して、候補から選ぶ。全件は読まない)
async function pickPartnerAndItem() {
  await userEvent.type(screen.getByRole("combobox", { name: "取引先(任意)" }), "P");
  await userEvent.click(await screen.findByRole("option", { name: /得意先A/ }));
  await userEvent.type(screen.getByRole("combobox", { name: "品目(任意)" }), "ITEM");
  await userEvent.click(await screen.findByRole("option", { name: /品目A/ }));
}

function mockFetch(options: { analytics?: () => Response; warehouses?: () => Response } = {}) {
  const spy = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.startsWith("/api/company-settings")) return jsonResponse({ fiscal_year_start_month: "4" });
    if (u.startsWith("/api/partners")) {
      const types = (new URL(u, "http://localhost").searchParams.get("types")?.split(",") ?? []);
      return jsonResponse(types.includes("CUSTOMER") ? [{ id: "P-1", name: "得意先A", status: "active" }] : []);
    }
    if (u.startsWith("/api/products")) return jsonResponse([{ id: "ITEM-A", name: "品目A" }]);
    if (u.startsWith("/api/warehouses")) {
      return options.warehouses ? options.warehouses() : jsonResponse([{ id: "WH-A", name: "本社倉庫" }]);
    }
    if (u.startsWith("/api/analytics/shipments")) return options.analytics ? options.analytics() : jsonResponse(RESULT);
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

const analyticsCalls = (spy: ReturnType<typeof mockFetch>) =>
  spy.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/analytics/shipments"));

const startInput = () => screen.getByLabelText("開始日") as HTMLInputElement;
const endInput = () => screen.getByLabelText("終了日") as HTMLInputElement;
const csvButton = () => screen.getByRole("button", { name: "CSV ダウンロード" }) as HTMLButtonElement;

beforeEach(() => {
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

describe("出荷の分析の画面", () => {
  it("権限が無ければ、集計の画面を出さずに案内を出す", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, loading: false });
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "集計" })).toBeNull();
  });

  it("初期表示は今年度の期間で、CSV は押せない。倉庫と区分の条件を出す", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    expect(endInput().value).toBe("2027-03-31");
    expect(csvButton().disabled).toBe(true);
    expect(screen.getByLabelText("倉庫(任意)")).toBeTruthy();
    expect((screen.getByLabelText("区分") as HTMLSelectElement).value).toBe("all");
    expect(screen.getByRole("option", { name: "取引先なし" })).toBeTruthy();
  });

  it("取引先は候補検索で選ぶ(入力すると区分付きで取引先を読む)。倉庫の選択肢は倉庫の API から読む", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(screen.getByRole("option", { name: "本社倉庫" })).toBeTruthy());
    // 入力するまで、取引先の一覧は読まない
    expect(spy.mock.calls.map((c) => String(c[0])).some((u) => u.startsWith("/api/partners"))).toBe(false);
    await userEvent.type(screen.getByRole("combobox", { name: "取引先(任意)" }), "P");
    await waitFor(() => expect(spy.mock.calls.map((c) => String(c[0])).some((u) => u.startsWith("/api/partners?"))).toBe(true));
    const partnerCall = spy.mock.calls.map((c) => String(c[0])).find((u) => u.startsWith("/api/partners?"));
    expect(new URL(partnerCall!, "http://localhost").searchParams.get("types")).toContain("CUSTOMER");
    const warehouseCall = spy.mock.calls.map((c) => String(c[0])).find((u) => u.startsWith("/api/warehouses"));
    expect(warehouseCall).toBe("/api/warehouses?status=all");
  });

  it("集計ボタンで、単位・取引先・品目・倉庫・区分・前年比較の条件を付けて API を呼ぶ", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    await waitFor(() => expect(screen.getByRole("option", { name: "本社倉庫" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("集計の単位"), { target: { value: "warehouse" } });
    await pickPartnerAndItem();
    fireEvent.change(screen.getByLabelText("倉庫(任意)"), { target: { value: "WH-A" } });
    fireEvent.change(screen.getByLabelText("区分"), { target: { value: "partner" } });
    fireEvent.click(screen.getByLabelText("前年と比べる"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());
    const params = new URL(analyticsCalls(spy)[0], "http://localhost").searchParams;
    expect(params.get("from")).toBe("2026-04-01");
    expect(params.get("to")).toBe("2027-03-31");
    expect(params.get("groupBy")).toBe("warehouse");
    expect(params.get("partnerId")).toBe("P-1");
    expect(params.get("itemId")).toBe("ITEM-A");
    expect(params.get("warehouseId")).toBe("WH-A");
    expect(params.get("movementType")).toBe("partner");
    expect(params.get("compare")).toBe("true");
  });

  it("区分は既定の all を送り、倉庫は未選択なら送らない", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());
    const params = new URL(analyticsCalls(spy)[0], "http://localhost").searchParams;
    expect(params.get("movementType")).toBe("all");
    expect(params.has("warehouseId")).toBe(false);
  });

  it("結果の表・棒グラフ(出荷の色)・補足を出し、CSV を押せるようになる", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    const chart = await screen.findByRole("img", { name: /取引先別の出荷数量の棒グラフ/ });
    expect(chart.querySelectorAll("rect")).toHaveLength(1);
    expect(chart.querySelector("rect")?.getAttribute("fill")).toBe(CHART_THEMES.shipments.current);
    expect(screen.getByRole("table").textContent).toContain("合計");
    expect(screen.getByRole("table").textContent).toContain("25");
    expect(screen.getByText(MOVEMENT_NOTE)).toBeTruthy();
    expect(screen.queryByRole("note")).toBeNull();
    expect(csvButton().disabled).toBe(false);
  });

  it("品目の分類で集計した時は、分類の注意も出す", async () => {
    mockFetch({ analytics: () => jsonResponse({ ...RESULT, groupBy: "itemCategory", rows: [{ key: null, name: "未分類", quantity: 25, count: 5, previousQuantity: null, changeRate: null }] }) });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    expect(await screen.findByRole("note")).toHaveTextContent("無効にした分類は集計に使いません");
  });

  it("結果が 0 件の時は案内を出し、CSV は押せない", async () => {
    mockFetch({ analytics: () => jsonResponse({ ...RESULT, rows: [], totals: { quantity: 0, count: 0, previousQuantity: null, changeRate: null } }) });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    expect(await screen.findByText("該当する出荷はありません。")).toBeTruthy();
    expect(csvButton().disabled).toBe(true);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("前年と比べると、前年の数量と増減率の列を出す", async () => {
    mockFetch({
      analytics: () =>
        jsonResponse({
          ...RESULT,
          compare: true,
          previousFrom: "2025-04-01",
          previousTo: "2025-06-30",
          rows: [{ ...RESULT.rows[0], previousQuantity: 9, changeRate: 1 }],
          totals: { ...TOTALS_BASE, previousQuantity: 9, changeRate: 1 },
        }),
    });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(startInput().value).toBe("2026-04-01"));
    fireEvent.click(screen.getByLabelText("前年と比べる"));
    fireEvent.click(screen.getByRole("button", { name: "集計" }));

    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());
    expect(screen.getByRole("table").textContent).toContain("前年の数量");
    expect(screen.getByRole("table").textContent).toContain("+100.0%");
    expect(screen.getByRole("img", { name: /前年と比較/ })).toBeTruthy();
  });

  it("条件をクリアで、倉庫と区分も初期値に戻り、結果を消す", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(screen.getByRole("option", { name: "本社倉庫" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("倉庫(任意)"), { target: { value: "WH-A" } });
    fireEvent.change(screen.getByLabelText("区分"), { target: { value: "transfer" } });
    fireEvent.click(screen.getByRole("button", { name: "集計" }));
    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));

    expect((screen.getByLabelText("倉庫(任意)") as HTMLSelectElement).value).toBe("");
    expect((screen.getByLabelText("区分") as HTMLSelectElement).value).toBe("all");
    expect(screen.queryByRole("table")).toBeNull();
  });
});
