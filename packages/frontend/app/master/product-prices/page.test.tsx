import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import userEvent from "@testing-library/user-event";
import { priceRecordFixture } from "./_test-support/price-api-fixtures";

const mockUsePagePermissions = vi.fn();
vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => mockUsePagePermissions(),
}));

const mockSearchParamsGet = vi.fn<(key: string) => string | null>(() => null);
vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: mockSearchParamsGet }),
}));

async function importPage() {
  const mod = await import("./page");
  return mod.default;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function basePermissions() {
  return {
    canCreate: true,
    canUpdate: true,
    canDelete: true,
    canRead: true,
    loading: false,
    isProductPriceWfEnabled: false,
  };
}

function mockAllFetches(fetchSpy: ReturnType<typeof vi.fn>, opts: { prices?: unknown[] } = {}) {
  fetchSpy.mockImplementation(async (url: string) => {
    const u = url.toString();
    if (u.includes("/api/company-settings")) return jsonResponse({ is_pagination_enabled: false });
    if (u.includes("/api/products")) return jsonResponse([]);
    if (u.includes("/api/partners")) return jsonResponse([]);
    if (u.includes("/api/units")) return jsonResponse([]);
    if (u.includes("/api/product-prices")) return jsonResponse(opts.prices ?? []);
    return jsonResponse({});
  });
}

beforeEach(() => {
  mockSearchParamsGet.mockReturnValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("AdminProductPricesPage", () => {
  it("権限確認中はLoadingGateを表示する", async () => {
    mockUsePagePermissions.mockReturnValue({ ...basePermissions(), loading: true });
    const fetchSpy = vi.fn();
    mockAllFetches(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const Page = await importPage();

    render(<Page />, { wrapper: SwrTestWrapper });

    expect(screen.getByText("権限を確認中...")).toBeInTheDocument();
  });

  it("canRead:falseの場合はAccessDeniedInlineを表示する", async () => {
    mockUsePagePermissions.mockReturnValue({ ...basePermissions(), canRead: false });
    const fetchSpy = vi.fn();
    mockAllFetches(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const Page = await importPage();

    render(<Page />, { wrapper: SwrTestWrapper });

    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeInTheDocument();
  });

  it("canRead:trueの場合は一覧取得後にタイトルとテーブルを表示する", async () => {
    mockUsePagePermissions.mockReturnValue(basePermissions());
    const fetchSpy = vi.fn();
    mockAllFetches(fetchSpy, {
      prices: [
        priceRecordFixture({
          id: "PRICE-1",
          itemId: "ITEM-1",
          priceType: "SALES",
          unitPrice: 100,
          unitCode: "KG",
          status: "active",
        }),
      ],
    });
    vi.stubGlobal("fetch", fetchSpy);
    const Page = await importPage();

    render(<Page />, { wrapper: SwrTestWrapper });

    await waitFor(() => expect(screen.getByText("¥100")).toBeInTheDocument());
    expect(screen.getByText("💰 品目単価マスタ")).toBeInTheDocument();
  });

  it("「新規個別登録・CSVインポート」クリックでフォームをモーダルで開き、✕で閉じる(REQ-024)", async () => {
    mockUsePagePermissions.mockReturnValue(basePermissions());
    const fetchSpy = vi.fn();
    mockAllFetches(fetchSpy);
    vi.stubGlobal("fetch", fetchSpy);
    const Page = await importPage();

    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(screen.queryByText("権限を確認中...")).not.toBeInTheDocument());

    await userEvent.click(
      screen.getByRole("button", { name: "➕ 新規個別登録・CSVインポート" }),
    );
    expect(screen.getByText("🔏 特値・個別価格の個別登録")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    expect(screen.queryByText("🔏 特値・個別価格の個別登録")).not.toBeInTheDocument();
  });
});
