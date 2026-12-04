import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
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

const BACKLOG_ROW = {
  salesOrderId: "SO-1",
  orderDate: "2026-11-09T15:00:00.000Z",
  partnerId: "P-1",
  partnerName: "テスト商事",
  salesOrderItemId: "SOI-1",
  itemId: "ITEM-A",
  itemName: "品目A",
  quantity: 10,
  shippedQuantity: 4,
  remainingQuantity: 6,
  reservedQuantity: 2,
  deliveryDate: "2026-11-20",
};

const STOCK_ROW = {
  itemId: "ITEM-A",
  itemName: "品目A",
  stockQuantity: 10,
  reservedQuantity: 4,
  availableQuantity: 6,
  lastMovedAt: null,
  daysSinceLastMove: null,
};

const ABC_RESULT = {
  from: "2026-01-01",
  to: "2026-12-04",
  rows: [
    { rank: 1, itemId: "ITEM-P", itemName: "品目P", saleAmount: 700, returnAmount: 0, discountAmount: 0, correctionAmount: 0, netAmount: 700, cumulativeShare: 0.7, classification: "A" },
    { rank: 2, itemId: "ITEM-Q", itemName: "品目Q", saleAmount: 300, returnAmount: 100, discountAmount: 0, correctionAmount: 0, netAmount: 200, cumulativeShare: 0.9, classification: "B" },
  ],
  netTotal: 900,
  positiveNetTotal: 900,
  unassignedAmount: 250,
  unassignedCount: 1,
};

let fetchSpy: ReturnType<typeof vi.fn>;

function mockFetch(
  overrides: (url: string) => Response | undefined = () => undefined,
  options: { fiscalStartMonth?: string } = {},
) {
  fetchSpy = vi.fn(async (url: string) => {
    const u = String(url);
    const custom = overrides(u);
    if (custom) return custom;
    if (u.startsWith("/api/company-settings")) return jsonResponse({ fiscal_year_start_month: options.fiscalStartMonth ?? "4" });
    if (u.startsWith("/api/analytics/inventory/backlog")) return jsonResponse([BACKLOG_ROW]);
    if (u.startsWith("/api/analytics/inventory/stock")) return jsonResponse([STOCK_ROW]);
    if (u.startsWith("/api/analytics/inventory/abc")) return jsonResponse(ABC_RESULT);
    if (u.startsWith("/api/partners")) return jsonResponse([{ id: "P-1", name: "テスト商事" }]);
    if (u.startsWith("/api/products")) return jsonResponse([{ id: "ITEM-A", name: "品目A" }]);
    if (u.startsWith("/api/warehouses")) return jsonResponse([{ id: "WH1", name: "本社倉庫" }]);
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

const calledUrls = () => fetchSpy.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  clearSharedApiCache();
  mockUsePagePermissions.mockReturnValue({ canRead: true, loading: false });
  // 今日を 2026-12-04(日本時間)にそろえる(既定の期間の計算を確かめるため)
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T03:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("受注残・在庫の分析の画面", () => {
  it("閲覧の権限が無ければ、集計の API を呼ばずに権限の案内を出す", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, loading: false });
    mockFetch();
    const Page = await importPage();
    render(<Page />);
    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeInTheDocument();
    expect(calledUrls().filter((u) => u.startsWith("/api/analytics"))).toEqual([]);
  });

  it("既定は受注残のタブ。集計すると受注残の API を呼び、残数と出荷済みを表示する", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />);

    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("cell", { name: "テスト商事" })).toBeInTheDocument());
    expect(calledUrls()).toContain("/api/analytics/inventory/backlog");
    expect(screen.getByText("SO-1")).toBeInTheDocument();
    expect(screen.getByText("2026-11-20")).toBeInTheDocument();
  });

  it("受注残の絞り込みは、取引先と受注日の期間をクエリにして送る", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect(calledUrls()).toContain("/api/partners?type=CUSTOMER"));

    fireEvent.change(screen.getByLabelText("取引先"), { target: { value: "P-1" } });
    fireEvent.change(screen.getByLabelText("受注日(から)"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("受注日(まで)"), { target: { value: "2026-11-30" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));

    await waitFor(() =>
      expect(calledUrls()).toContain(
        "/api/analytics/inventory/backlog?partnerId=P-1&orderDateFrom=2026-11-01&orderDateTo=2026-11-30",
      ),
    );
  });

  it("在庫のタブでは、動きが無い日数の条件を付けて在庫の API を呼ぶ", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />);

    fireEvent.click(screen.getByRole("button", { name: "在庫" }));
    fireEvent.change(screen.getByLabelText("動きが無い日数(以上)"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));

    await waitFor(() => expect(screen.getByText("有効在庫")).toBeInTheDocument());
    expect(calledUrls()).toContain("/api/analytics/inventory/stock?staleDays=90");
    // 最後に動いた日が無い品目は「-」
    expect(screen.getAllByText("-").length).toBeGreaterThan(0);
  });

  it("ABC分析のタブでは、期間の純売上と A・B・C の区分を表示する", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />);

    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));

    await waitFor(() => expect(screen.getByRole("cell", { name: "品目P" })).toBeInTheDocument());
    expect(calledUrls().some((u) => u.startsWith("/api/analytics/inventory/abc?from=") && u.includes("&to="))).toBe(true);
    expect(screen.getByText("70.0%")).toBeInTheDocument();
    expect(screen.getByText("250 円(1 件)")).toBeInTheDocument();
  });

  it("ABC分析の既定の期間は、会社設定の年度の開始月(4月)からの今年度(4月1日〜今日)", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    await waitFor(() => expect(calledUrls()).toContain("/api/company-settings"));
    expect((screen.getByLabelText("期間(開始)") as HTMLInputElement).value).toBe("2026-04-01");
    expect((screen.getByLabelText("期間(終了)") as HTMLInputElement).value).toBe("2026-12-04");
  });

  it("年度の開始月が 1 月の会社では、ABC分析の既定の期間は 1 月 1 日から今日まで", async () => {
    mockFetch(undefined, { fiscalStartMonth: "1" });
    const Page = await importPage();
    render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    await waitFor(() => expect((screen.getByLabelText("期間(開始)") as HTMLInputElement).value).toBe("2026-01-01"));
    expect((screen.getByLabelText("期間(終了)") as HTMLInputElement).value).toBe("2026-12-04");
  });

  it("API が失敗したら、その理由を表示する", async () => {
    mockFetch((u) =>
      u.startsWith("/api/analytics/inventory/abc")
        ? jsonResponse({ success: false, message: "終了日は開始日より後にしてください" }, 400)
        : undefined,
    );
    const Page = await importPage();
    render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("終了日は開始日より後にしてください")).toBeInTheDocument());
  });

  it("集計する前は CSV のボタンが押せない(集計後に表の内容を CSV にする)", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />);
    const csvButton = screen.getByRole("button", { name: "CSVをダウンロード" });
    expect(csvButton).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("cell", { name: "テスト商事" })).toBeInTheDocument());
    expect(csvButton).not.toBeDisabled();
  });
});
