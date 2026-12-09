import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { clearSharedApiCache } from "../../_shared/hooks/use-api-fetch";
import { CHART_VISIBILITY_STORAGE_KEY, resetChartVisibilityForTest } from "../_shared/use-chart-visibility";

// 注残・在庫の分析の画面のタブ構成と、発注残・ABC分析の基準の切替(page.test.tsx と同じ準備を最小限にしたもの)
const mockUsePagePermissions = vi.fn();
vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => mockUsePagePermissions(),
}));

function importPage() {
  return import("./page").then((mod) => mod.default);
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

const ABC_RESULT = {
  basis: "sales",
  from: "2026-01-01",
  to: "2026-12-04",
  rows: [
    { rank: 1, itemId: "ITEM-P", itemName: "品目P", saleAmount: 700, returnAmount: 0, discountAmount: 0, correctionAmount: 0, netAmount: 700, cumulativeShare: 0.7, classification: "A" },
  ],
  netTotal: 700,
  positiveNetTotal: 700,
  unassignedAmount: 0,
  unassignedCount: 0,
};

let fetchSpy: ReturnType<typeof vi.fn>;

function mockFetch(abcOverride: (url: string) => boolean = () => false, abcBody: unknown = ABC_RESULT) {
  fetchSpy = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.startsWith("/api/company-settings")) return jsonResponse({ fiscal_year_start_month: "4" });
    if (u.startsWith("/api/analytics/inventory/abc")) return jsonResponse(abcOverride(u) ? abcBody : ABC_RESULT);
    if (u.startsWith("/api/analytics/inventory/purchase-backlog")) return jsonResponse([]);
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", fetchSpy);
}

const calledUrls = () => fetchSpy.mock.calls.map((c) => String(c[0]));

function resetVisibility() {
  window.localStorage.clear();
  resetChartVisibilityForTest();
}

beforeEach(() => {
  clearSharedApiCache();
  resetVisibility();
  mockUsePagePermissions.mockReturnValue({ canRead: true, loading: false });
});

afterEach(() => {
  resetVisibility();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("注残・在庫の分析の画面のタブ", () => {
  it("タブは 受注残 → 発注残 → 在庫 → ABC分析 の順。画面名は注残・在庫の分析", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    expect(screen.getByText("🏭 注残・在庫の分析")).toBeInTheDocument();
    const tabNames = screen
      .getAllByRole("button")
      .map((b) => b.textContent)
      .filter((t) => ["受注残", "発注残", "在庫", "ABC分析"].includes(t ?? ""));
    expect(tabNames).toEqual(["受注残", "発注残", "在庫", "ABC分析"]);
  });

  it("発注残のタブは発注残の API を呼ぶ", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "発注残" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("該当する発注残はありません。")).toBeInTheDocument());
    expect(calledUrls()).toContain("/api/analytics/inventory/purchase-backlog");
  });

  it("ABC分析の既定の基準は売上で、basis=sales を送る", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    expect((screen.getByLabelText("基準") as HTMLSelectElement).value).toBe("sales");
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("cell", { name: "品目P" })).toBeInTheDocument());
    expect(calledUrls().some((u) => u.includes("basis=sales"))).toBe(true);
  });

  it("ABC分析の基準を仕入にすると basis=purchases で集計し、列の名前を仕入に切り替える", async () => {
    const purchasesResult = {
      ...ABC_RESULT,
      basis: "purchases",
      rows: [{ ...ABC_RESULT.rows[0], saleAmount: 800, netAmount: 800 }],
      netTotal: 800,
      positiveNetTotal: 800,
    };
    mockFetch((u) => u.includes("basis=purchases"), purchasesResult);
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    fireEvent.change(screen.getByLabelText("基準"), { target: { value: "purchases" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));

    await waitFor(() => expect(screen.getByRole("columnheader", { name: "純仕入" })).toBeInTheDocument());
    expect(calledUrls().some((u) => u.startsWith("/api/analytics/inventory/abc?") && u.includes("basis=purchases"))).toBe(true);
    expect(screen.getByRole("columnheader", { name: "仕入" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "純売上" })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "品目別の純仕入のパレート図" })).toBeInTheDocument();
  });

  it("ABC分析の「グラフを表示する」を外すと、パレート図は消え、表は残る", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("img", { name: "品目別の純売上のパレート図" })).toBeInTheDocument());

    fireEvent.click(screen.getByRole("checkbox", { name: "グラフを表示する" }));
    expect(screen.queryByRole("img", { name: "品目別の純売上のパレート図" })).not.toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "品目P" })).toBeInTheDocument();
    expect(window.localStorage.getItem(CHART_VISIBILITY_STORAGE_KEY)).toBe("false");
  });

  it("条件をクリアしても「グラフを表示する」の設定は変わらない", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "グラフを表示する" }));
    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect((screen.getByRole("checkbox", { name: "グラフを表示する" }) as HTMLInputElement).checked).toBe(false);
  });
});
