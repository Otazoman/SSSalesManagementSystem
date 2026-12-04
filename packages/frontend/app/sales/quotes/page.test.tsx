import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, waitFor, fireEvent } from "@testing-library/react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { quoteRecordFixture } from "./_test-support/quote-api-fixtures";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: SwrTestWrapper });

const mockUsePagePermissions = vi.fn();
vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => mockUsePagePermissions(),
}));

const mockUsePermissionContext = vi.fn();
vi.mock("../../_shared/app/permission-context", () => ({
  usePermissionContext: () => mockUsePermissionContext(),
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

function mockFetch(quotes: unknown[] = []) {
  const fetchSpy = vi.fn(async (url: string) => {
    const u = url.toString();
    if (u.includes("/api/quotes")) return jsonResponse(quotes);
    // company-settings, partners, products, users, departments, units, tax-categories等、
    // 一覧画面のマスタ取得系はすべて空応答で十分(このスモークテストの対象はLIST表示のみ)
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

beforeEach(() => {
  mockSearchParamsGet.mockReturnValue(null);
  mockUsePermissionContext.mockReturnValue({ user: { id: "user-1", employeeNumber: "E001" } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("QuotesPage", () => {
  it("権限確認中はLoadingGateを表示する", async () => {
    mockUsePagePermissions.mockReturnValue({
      canCreate: false,
      canRead: false,
      canUpdate: false,
      canDelete: false,
      isQuoteWfEnabled: false,
      loading: true,
    });
    mockFetch();
    const Page = await importPage();

    render(<Page />);

    expect(screen.getByText("権限を確認中...")).toBeInTheDocument();
  });

  it("canRead:falseの場合はAccessDeniedInlineを表示する", async () => {
    mockUsePagePermissions.mockReturnValue({
      canCreate: false,
      canRead: false,
      canUpdate: false,
      canDelete: false,
      isQuoteWfEnabled: false,
      loading: false,
    });
    mockFetch();
    const Page = await importPage();

    render(<Page />);

    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeInTheDocument();
  });

  it("canRead:trueの場合は見出しと空の見積一覧を表示する(LISTビュー既定)", async () => {
    mockUsePagePermissions.mockReturnValue({
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
      isQuoteWfEnabled: false,
      loading: false,
    });
    mockFetch([]);
    const Page = await importPage();

    render(<Page />);

    expect(screen.getByText("📄 見積管理")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("該当 0 件")).toBeInTheDocument());
  });

  it("見積データがある場合は一覧に反映される", async () => {
    mockUsePagePermissions.mockReturnValue({
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
      isQuoteWfEnabled: false,
      loading: false,
    });
    mockFetch([
      quoteRecordFixture({
        id: "Q-1",
        title: "テスト見積",
        customerId: "CUST-1",
        status: "DRAFT",
        totalAmount: 1000,
      }),
    ]);
    const Page = await importPage();

    render(<Page />);

    await waitFor(() => expect(screen.getByText("該当 1 件")).toBeInTheDocument());
  });

  it("canCreate:falseの場合はCSVダウンロードボタンが無効になる", async () => {
    mockUsePagePermissions.mockReturnValue({
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: true,
      isQuoteWfEnabled: false,
      loading: false,
    });
    mockFetch();
    const Page = await importPage();

    render(<Page />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "📥 CSVダウンロード" })).toBeDisabled(),
    );
  });
});

// TSK-008 段階2: 一括メール送信など、サーバーで更新の権限を確かめる操作のボタンは、画面でも更新の権限で出し分ける
// (選んだ件数が0件の時も無効になるため、行を1件選んだ状態で確かめる)
describe("QuotesPage: 更新の権限とボタン", () => {
  async function renderWithSelectedRow(canUpdate: boolean) {
    mockUsePagePermissions.mockReturnValue({
      canCreate: true,
      canRead: true,
      canUpdate,
      canDelete: true,
      isQuoteWfEnabled: false,
      loading: false,
    });
    mockFetch([quoteRecordFixture({ id: "Q-1", title: "テスト見積", customerId: "CUST-1", status: "APPROVED", totalAmount: 1000 })]);
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect(screen.getByText("該当 1 件")).toBeInTheDocument());
    // 一覧の行の選択欄を押す(検索欄など、ほかのチェックボックスと取り違えないように)
    fireEvent.click(screen.getAllByRole("checkbox").find((el) => el.closest("tbody"))!);
  }

  it("更新の権限が無ければ、行を選んでも押せない", async () => {
    await renderWithSelectedRow(false);
    expect(screen.getByRole("button", { name: /メール一括送信 \(1件\)/ })).toBeDisabled();
  });

  it("更新の権限があれば、行を選ぶと押せる", async () => {
    await renderWithSelectedRow(true);
    expect(screen.getByRole("button", { name: /メール一括送信 \(1件\)/ })).toBeEnabled();
  });
});
