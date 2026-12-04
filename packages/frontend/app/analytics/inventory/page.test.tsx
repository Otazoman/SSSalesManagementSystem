import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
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

const STOCK_RESULT = {
  valuation: "lastPurchase",
  from: null,
  to: null,
  rows: [
    {
      itemId: "ITEM-A",
      itemName: "品目A",
      stockQuantity: 10,
      reservedQuantity: 4,
      availableQuantity: 6,
      lastMovedAt: null,
      daysSinceLastMove: null,
      unitCost: 120,
      stockValue: 1200,
    },
    {
      itemId: "ITEM-B",
      itemName: "品目B",
      stockQuantity: 3,
      reservedQuantity: 0,
      availableQuantity: 3,
      lastMovedAt: null,
      daysSinceLastMove: null,
      unitCost: null,
      stockValue: null,
    },
  ],
  totalStockValue: 1200,
  unknownCostCount: 1,
};

const ABC_RESULT = {
  basis: "sales",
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
    if (u.startsWith("/api/analytics/inventory/stock")) return jsonResponse(STOCK_RESULT);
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

describe("注残・在庫の分析の画面", () => {
  it("閲覧の権限が無ければ、集計の API を呼ばずに権限の案内を出す", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, loading: false });
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeInTheDocument();
    expect(calledUrls().filter((u) => u.startsWith("/api/analytics"))).toEqual([]);
  });

  it("既定は受注残のタブ。集計すると受注残の API を呼び、残数と出荷済みを表示する", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });

    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("cell", { name: "テスト商事" })).toBeInTheDocument());
    expect(calledUrls()).toContain("/api/analytics/inventory/backlog");
    expect(screen.getByText("SO-1")).toBeInTheDocument();
    expect(screen.getByText("2026-11-20")).toBeInTheDocument();
  });

  it("受注残の絞り込みは、取引先と受注日の期間をクエリにして送る", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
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
    render(<Page />, { wrapper: SwrTestWrapper });

    fireEvent.click(screen.getByRole("button", { name: "在庫" }));
    fireEvent.change(screen.getByLabelText("動きが無い日数(以上)"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));

    await waitFor(() => expect(screen.getByText("有効在庫")).toBeInTheDocument());
    expect(calledUrls()).toContain("/api/analytics/inventory/stock?staleDays=90&valuation=lastPurchase");
    // 最後に動いた日が無い品目は「-」
    expect(screen.getAllByText("-").length).toBeGreaterThan(0);
  });

  it("ABC分析のタブでは、期間の純売上と A・B・C の区分を表示する", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });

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
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    await waitFor(() => expect(calledUrls()).toContain("/api/company-settings"));
    expect((screen.getByLabelText("期間(開始)") as HTMLInputElement).value).toBe("2026-04-01");
    expect((screen.getByLabelText("期間(終了)") as HTMLInputElement).value).toBe("2026-12-04");
  });

  it("年度の開始月が 1 月の会社では、ABC分析の既定の期間は 1 月 1 日から今日まで", async () => {
    mockFetch(undefined, { fiscalStartMonth: "1" });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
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
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("終了日は開始日より後にしてください")).toBeInTheDocument());
  });

  it("集計する前は CSV のボタンが押せない(集計後に表の内容を CSV にする)", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    const csvButton = screen.getByRole("button", { name: "CSVをダウンロード" });
    expect(csvButton).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("cell", { name: "テスト商事" })).toBeInTheDocument());
    expect(csvButton).not.toBeDisabled();
  });

  it("在庫の既定は最終仕入原価法で、総平均法の期間の入力は出さない。評価単価・在庫金額と合計を表示する", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "在庫" }));
    expect((screen.getByLabelText("評価の方法") as HTMLSelectElement).value).toBe("lastPurchase");
    expect(screen.queryByLabelText("期間(開始)")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("cell", { name: "1,200" })).toBeInTheDocument());
    expect(calledUrls()).toContain("/api/analytics/inventory/stock?valuation=lastPurchase");
    expect(screen.getByRole("cell", { name: "120" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "単価不明" })).toBeInTheDocument();
    // 合計は単価が分かる品目だけ。単価不明は 1 品目
    expect(screen.getByText("1,200 円")).toBeInTheDocument();
    expect(screen.getByText("1 品目")).toBeInTheDocument();
    expect(screen.getByText(/は在庫金額を出さず、合計にも含めません/)).toBeInTheDocument();
    expect(screen.getByText("評価単価")).toBeInTheDocument();
    expect(screen.getByText("在庫金額")).toBeInTheDocument();
  });

  it("総平均法を選ぶと期間の入力が出る(既定は今年度の 4 月 1 日〜今日)し、期間をクエリにして送る", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "在庫" }));
    fireEvent.change(screen.getByLabelText("評価の方法"), { target: { value: "totalAverage" } });
    await waitFor(() => expect((screen.getByLabelText("期間(開始)") as HTMLInputElement).value).toBe("2026-04-01"));
    expect((screen.getByLabelText("期間(終了)") as HTMLInputElement).value).toBe("2026-12-04");

    fireEvent.change(screen.getByLabelText("期間(開始)"), { target: { value: "2026-10-01" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() =>
      expect(calledUrls()).toContain("/api/analytics/inventory/stock?valuation=totalAverage&from=2026-10-01&to=2026-12-04"),
    );
  });

  it("総平均法で期間を空にしたまま集計すると、API を呼ばずに案内を出す", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "在庫" }));
    fireEvent.change(screen.getByLabelText("評価の方法"), { target: { value: "totalAverage" } });
    await waitFor(() => expect((screen.getByLabelText("期間(開始)") as HTMLInputElement).value).toBe("2026-04-01"));
    fireEvent.change(screen.getByLabelText("期間(開始)"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("総平均法は期間の開始日と終了日を指定してください")).toBeInTheDocument());
    expect(calledUrls().filter((u) => u.startsWith("/api/analytics/inventory/stock"))).toEqual([]);
  });

  it("月別総平均法を選ぶと期間の入力は出ず、締めた月の単価を使う旨(◯年◯月の締めの単価)を表示する", async () => {
    mockFetch((u) =>
      u.startsWith("/api/analytics/inventory/stock")
        ? jsonResponse({
            ...STOCK_RESULT,
            valuation: "monthlyAverage",
            costMonth: "2026-10",
            message: null,
            rows: [{ ...STOCK_RESULT.rows[0], unitCost: 85, stockValue: 850 }],
            totalStockValue: 850,
            unknownCostCount: 0,
          })
        : undefined,
    );
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "在庫" }));
    fireEvent.change(screen.getByLabelText("評価の方法"), { target: { value: "monthlyAverage" } });
    expect(screen.queryByLabelText("期間(開始)")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("2026年10月の締めの単価を使っています")).toBeInTheDocument());
    expect(calledUrls()).toContain("/api/analytics/inventory/stock?valuation=monthlyAverage");
  });

  it("月別総平均法で、まだ締めた月が無ければ、締めるように案内する", async () => {
    mockFetch((u) =>
      u.startsWith("/api/analytics/inventory/stock")
        ? jsonResponse({
            ...STOCK_RESULT,
            valuation: "monthlyAverage",
            costMonth: null,
            message: "在庫の月次の締めがまだ無いため、評価単価は分かりません(在庫の月次の締めで月を締めてください)",
          })
        : undefined,
    );
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "在庫" }));
    fireEvent.change(screen.getByLabelText("評価の方法"), { target: { value: "monthlyAverage" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText(/在庫の月次の締めがまだ無いため/)).toBeInTheDocument());
  });

  it("在庫の条件をクリアすると、条件が既定に戻り、表示中の結果も消える(CSV は押せなくなる)", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "在庫" }));
    fireEvent.change(screen.getByLabelText("評価の方法"), { target: { value: "totalAverage" } });
    fireEvent.change(screen.getByLabelText("動きが無い日数(以上)"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("cell", { name: "1,200" })).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect((screen.getByLabelText("評価の方法") as HTMLSelectElement).value).toBe("lastPurchase");
    expect((screen.getByLabelText("動きが無い日数(以上)") as HTMLInputElement).value).toBe("");
    expect(screen.queryByLabelText("期間(開始)")).not.toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "1,200" })).not.toBeInTheDocument();
    expect(screen.getByText("条件を指定して「集計する」を押してください。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "CSVをダウンロード" })).toBeDisabled();
  });

  it("在庫の該当が 0 件なら CSV は押せない", async () => {
    mockFetch((u) => (u.startsWith("/api/analytics/inventory/stock") ? jsonResponse({ ...STOCK_RESULT, rows: [], totalStockValue: 0, unknownCostCount: 0 }) : undefined));
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "在庫" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("該当する品目はありません。")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "CSVをダウンロード" })).toBeDisabled();
  });

  it("受注残の条件をクリアすると、取引先などが空に戻り、結果も消える", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(calledUrls()).toContain("/api/partners?type=CUSTOMER"));
    fireEvent.change(screen.getByLabelText("取引先"), { target: { value: "P-1" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("cell", { name: "テスト商事" })).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect((screen.getByLabelText("取引先") as HTMLSelectElement).value).toBe("");
    expect(screen.queryByRole("cell", { name: "テスト商事" })).not.toBeInTheDocument();
    expect(screen.getByText("条件を指定して「集計する」を押してください。")).toBeInTheDocument();
  });

  it("ABC分析の条件をクリアすると、期間が今年度の既定に戻り、結果も消える", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    await waitFor(() => expect(calledUrls()).toContain("/api/company-settings"));
    fireEvent.change(screen.getByLabelText("期間(開始)"), { target: { value: "2026-11-01" } });
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("cell", { name: "品目P" })).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect((screen.getByLabelText("期間(開始)") as HTMLInputElement).value).toBe("2026-04-01");
    expect(screen.queryByRole("cell", { name: "品目P" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "CSVをダウンロード" })).toBeDisabled();
  });

  it("ABC分析の上にパレート図を出す(純売上がプラスの品目を棒にし、累計の比率を重ねる)", async () => {
    mockFetch();
    const Page = await importPage();
    const { container } = render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("img", { name: "品目別の純売上のパレート図" })).toBeInTheDocument());
    expect(container.querySelectorAll('svg[aria-label="品目別の純売上のパレート図"] rect')).toHaveLength(2);
    expect(screen.getByText("純売上がプラスの品目を表示しています(0 以下の品目は表に残ります)。")).toBeInTheDocument();
  });

  it("パレート図は純売上が 0 以下の品目を描かず、30 品目を超える分は「その他」の 1 本にまとめる", async () => {
    const manyRows = Array.from({ length: 32 }, (_, i) => ({
      rank: i + 1,
      itemId: `ITEM-${i}`,
      itemName: `品目${i}`,
      saleAmount: 100,
      returnAmount: 0,
      discountAmount: 0,
      correctionAmount: 0,
      netAmount: 100 - i,
      cumulativeShare: 0,
      classification: "A",
    }));
    mockFetch((u) =>
      u.startsWith("/api/analytics/inventory/abc")
        ? jsonResponse({ ...ABC_RESULT, rows: [...manyRows, { ...manyRows[0], itemId: "ITEM-NEG", itemName: "赤字", netAmount: -50 }] })
        : undefined,
    );
    const Page = await importPage();
    const { container } = render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("img", { name: "品目別の純売上のパレート図" })).toBeInTheDocument());
    // 上位 30 品目 + 「その他」1 本(残りの 2 品目)。赤字の品目は描かない
    expect(container.querySelectorAll('svg[aria-label="品目別の純売上のパレート図"] rect')).toHaveLength(31);
    expect(screen.getByText(/上位 30 品目を表示しています。残り 2 品目は「その他」にまとめています/)).toBeInTheDocument();
  });

  it("ABC分析の条件をクリアすると、パレート図も消える", async () => {
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    fireEvent.click(screen.getByRole("button", { name: "ABC分析" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByRole("img", { name: "品目別の純売上のパレート図" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect(screen.queryByRole("img", { name: "品目別の純売上のパレート図" })).not.toBeInTheDocument();
  });
});
