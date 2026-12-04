import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { BalancesResponse } from "shared/analytics/balances";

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

const receivableBody: BalancesResponse = {
  kind: "receivable",
  asOf: "2026-12-04",
  rows: [
    {
      partnerId: "P-1",
      partnerName: "得意先A",
      aging0To30: 6000,
      aging31To60: 0,
      aging61To90: 0,
      aging91Plus: 0,
      billingBalance: 6000,
      advanceBillingBalance: 0,
      unbilledSales: 11000,
      unappliedReceipts: 0,
    },
  ],
  totals: {
    aging0To30: 6000,
    aging31To60: 0,
    aging61To90: 0,
    aging91Plus: 0,
    billingBalance: 6000,
    advanceBillingBalance: 0,
    unbilledSales: 11000,
    unappliedReceipts: 0,
  },
  notes: [],
};

const payableBody: BalancesResponse = {
  kind: "payable",
  asOf: "2026-12-04",
  rows: [
    {
      partnerId: "S-1",
      partnerName: "仕入先A",
      aging0To30: 0,
      aging31To60: 8000,
      aging61To90: 0,
      aging91Plus: 0,
      payableBalance: 8000,
      unappliedDisbursements: 0,
    },
  ],
  totals: { aging0To30: 0, aging31To60: 8000, aging61To90: 0, aging91Plus: 0, payableBalance: 8000, unappliedDisbursements: 0 },
  notes: ["買掛は仕入の支払済みか(payment_status)の2値で判定するため、一部だけ支払った仕入は全額を残高に含めます。"],
};

function mockFetch() {
  const fetchSpy = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes("kind=payable")) return jsonResponse(payableBody);
    if (u.includes("kind=receivable")) return jsonResponse(receivableBody);
    return jsonResponse({ success: false, message: "not found" }, 404);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

const calledUrls = (spy: ReturnType<typeof mockFetch>) => spy.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  mockUsePagePermissions.mockReturnValue({ canRead: true, loading: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("売掛・買掛の残高の画面", () => {
  it("初期表示は売掛を今日の基準日で読み、得意先の行と合計行を出す", async () => {
    const fetchSpy = mockFetch();
    const Page = await importPage();
    render(<Page />);

    expect(await screen.findByText("得意先A")).toBeTruthy();
    expect(screen.getByText("合計")).toBeTruthy();
    const urls = calledUrls(fetchSpy);
    expect(urls.some((u) => /\/api\/analytics\/balances\?asOf=\d{4}-\d{2}-\d{2}&kind=receivable/.test(u))).toBe(true);
    // 0 は「-」で出す
    expect(screen.getAllByText("-").length).toBeGreaterThan(0);
  });

  it("買掛のタブに切り替えると kind=payable で読み直し、注記を表の下に出す", async () => {
    const fetchSpy = mockFetch();
    const Page = await importPage();
    render(<Page />);
    await screen.findByText("得意先A");

    fireEvent.click(screen.getByRole("button", { name: "買掛(仕入先)" }));

    expect(await screen.findByText("仕入先A")).toBeTruthy();
    expect(calledUrls(fetchSpy).some((u) => u.includes("kind=payable"))).toBe(true);
    expect(screen.getByText(/一部だけ支払った仕入は全額を残高に含めます/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "買掛(仕入先)" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("基準日を変えて表示すると、その日付で読み直す", async () => {
    const fetchSpy = mockFetch();
    const Page = await importPage();
    render(<Page />);
    await screen.findByText("得意先A");

    const input = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2026-11-30" } });
    fireEvent.click(screen.getByRole("button", { name: "表示" }));

    await waitFor(() => expect(calledUrls(fetchSpy).some((u) => u.includes("asOf=2026-11-30"))).toBe(true));
  });

  it("CSV ダウンロードは、表示している内容から作る(ファイル名は種類と基準日)", async () => {
    mockFetch();
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:balances");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const Page = await importPage();
    render(<Page />);
    await screen.findByText("得意先A");
    fireEvent.click(screen.getByRole("button", { name: "CSVダウンロード" }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalled();
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob?.type).toBe("text/csv;charset=utf-8");
    clickSpy.mockRestore();
  });

  it("読み込みに失敗したら、エラーを出す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ success: false, message: "基準日が不正です" }, 400)));
    const Page = await importPage();
    render(<Page />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("基準日が不正です")).toBeTruthy();
  });

  it("画面の閲覧権限が無い時は、権限の案内を出し、読み込まない", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, loading: false });
    const fetchSpy = mockFetch();
    const Page = await importPage();
    render(<Page />);
    expect(screen.getByText(/この画面を閲覧する権限がありません/)).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
