import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

const mockUsePagePermissions = vi.fn();
vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => mockUsePagePermissions(),
}));

async function importPage() {
  const mod = await import("./page");
  return mod.default;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const previewBody = {
  type: "sales_invoices",
  columns: [
    { key: "documentId", label: "伝票番号" },
    { key: "amount", label: "金額" },
  ],
  rows: [
    { documentId: "SI-1", amount: 1200 },
    { documentId: "SI-2", amount: null },
  ],
  totalCount: 150,
  previewLimit: 100,
};

beforeEach(() => {
  mockUsePagePermissions.mockReturnValue({ canRead: true, loading: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("AnalyticsExtractPage", () => {
  it("閲覧の権限が無ければ、権限の案内を出す", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, loading: false });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();
    render(<Page />);
    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeInTheDocument();
  });

  it("抽出すると、条件をクエリにして呼び、先頭の行と総件数を出す", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/analytics/extract?")) return jsonResponse(previewBody);
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const Page = await importPage();
    render(<Page />);

    fireEvent.click(screen.getByRole("button", { name: /抽出する/ }));

    await waitFor(() => expect(screen.getByText(/全 150 行のうち、先頭 2 行を表示/)).toBeInTheDocument());
    expect(screen.getByText("SI-1")).toBeInTheDocument();
    expect(screen.getByText("1,200")).toBeInTheDocument();
    const extractCall = fetchMock.mock.calls.find(([url]) => String(url).startsWith("/api/analytics/extract?"));
    expect(extractCall?.[0]).toBe("/api/analytics/extract?type=sales_invoices");
  });

  it("CSV の上限を超えた時は、サーバーの文言を出す", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/analytics/extract/csv-download")) {
        return jsonResponse({ success: false, message: "件数が多すぎます。条件を絞ってください(上限 10,000 行)" }, 400);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const Page = await importPage();
    render(<Page />);

    fireEvent.click(screen.getByRole("button", { name: /CSVをダウンロード/ }));

    await waitFor(() =>
      expect(screen.getByText("件数が多すぎます。条件を絞ってください(上限 10,000 行)")).toBeInTheDocument(),
    );
  });
});
