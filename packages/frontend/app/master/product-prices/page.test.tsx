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

// TSK-020: 一覧の「無効化」ボタンの権限(承認機能が無効な時は削除の権限だけ、有効な時は更新の権限も要る)
describe("TSK-020: 無効化ボタンの権限", () => {
  async function renderWithPermissions(perms: Partial<ReturnType<typeof basePermissions>>) {
    mockUsePagePermissions.mockReturnValue({ ...basePermissions(), ...perms });
    const fetchSpy = vi.fn();
    mockAllFetches(fetchSpy, {
      prices: [
        priceRecordFixture({ id: "PRICE-1", itemId: "ITEM-1", priceType: "SALES", unitPrice: 100, unitCode: "KG", status: "active" }),
      ],
    });
    vi.stubGlobal("fetch", fetchSpy);
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(screen.getByText("¥100")).toBeInTheDocument());
    return screen.getByRole("button", { name: "無効化" });
  }

  it("承認無効で削除の権限だけなら、無効化ボタンを押せる", async () => {
    const button = await renderWithPermissions({ canCreate: false, canUpdate: false, canDelete: true, isProductPriceWfEnabled: false });
    expect(button).toBeEnabled();
  });

  it("承認無効で削除の権限が無ければ、無効化ボタンは押せない", async () => {
    const button = await renderWithPermissions({ canCreate: true, canUpdate: true, canDelete: false, isProductPriceWfEnabled: false });
    expect(button).toBeDisabled();
  });

  it("承認有効で更新の権限が無ければ、無効化ボタンは押せない(仮登録の PUT に更新の権限が要る)", async () => {
    const button = await renderWithPermissions({ canCreate: true, canUpdate: false, canDelete: true, isProductPriceWfEnabled: true });
    expect(button).toBeDisabled();
  });

  it("承認有効で更新と削除の権限があれば、無効化ボタンを押せる(登録の権限が無くても押せる)", async () => {
    const button = await renderWithPermissions({ canCreate: false, canUpdate: true, canDelete: true, isProductPriceWfEnabled: true });
    expect(button).toBeEnabled();
  });
});

// 既存の行の編集は更新の権限、新規の行の登録は登録の権限で行う(一覧の「変更」ボタンと、フォームの保存ボタンの両方)
describe("既存行の編集と新規登録の権限", () => {
  async function renderPricesPage(perms: Partial<ReturnType<typeof basePermissions>>) {
    mockUsePagePermissions.mockReturnValue({ ...basePermissions(), ...perms });
    const fetchSpy = vi.fn();
    mockAllFetches(fetchSpy, {
      prices: [
        priceRecordFixture({ id: "PRICE-1", itemId: "ITEM-1", priceType: "SALES", unitPrice: 100, unitCode: "KG", status: "active" }),
      ],
    });
    vi.stubGlobal("fetch", fetchSpy);
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(screen.getByText("¥100")).toBeInTheDocument());
  }

  it("更新の権限だけのユーザーは既存行の「変更」を開いて保存できる(登録の権限は不要)", async () => {
    await renderPricesPage({ canCreate: false, canUpdate: true });

    expect(screen.getByRole("button", { name: "変更" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "変更" }));

    expect(screen.getByText("📝 特値・個別価格の編集修正")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
    expect(screen.queryByText("閲覧専用(操作権限なし)")).not.toBeInTheDocument();
  });

  it("登録の権限だけのユーザーは既存行の「変更」を押せず、新規登録のフォームは開ける", async () => {
    await renderPricesPage({ canCreate: true, canUpdate: false });

    expect(screen.getByRole("button", { name: "変更" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "➕ 新規個別登録・CSVインポート" }));
    expect(screen.getByText("🔏 特値・個別価格の個別登録")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "登録" })).toBeEnabled();
    expect(screen.queryByText("閲覧専用(操作権限なし)")).not.toBeInTheDocument();
  });
});
