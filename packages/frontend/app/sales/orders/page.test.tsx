import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { salesOrderRecordFixture } from "./_test-support/order-api-fixtures";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";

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

function mockFetch(orders: unknown[] = []) {
  const fetchSpy = vi.fn(async (url: string) => {
    const u = url.toString();
    if (u.includes("/api/sales-orders")) return jsonResponse(orders);
    // 一覧画面のマスタ取得系はすべて空応答で十分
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

// TSK-008 段階2: 一括メール送信など、サーバーで更新の権限を確かめる操作のボタンは、画面でも更新の権限で出し分ける
// (選んだ件数が0件の時も無効になるため、行を1件選んだ状態で確かめる)
describe("SalesOrdersPage: 更新の権限とボタン", () => {
  async function renderWithSelectedRow(canUpdate: boolean) {
    mockUsePagePermissions.mockReturnValue({
      canCreate: true,
      canRead: true,
      canUpdate,
      canDelete: true,
      isSalesOrderWfEnabled: false,
      loading: false,
    });
    mockFetch([salesOrderRecordFixture({ id: "SO-1", title: "テスト受注", partnerId: "P-1", status: "APPROVED", totalAmount: 1000 })]);
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect(screen.getByText("該当 1 件")).toBeInTheDocument());
    // 一覧の行の選択欄を押す(検索欄など、ほかのチェックボックスと取り違えないように)
    fireEvent.click(screen.getAllByRole("checkbox").find((el) => el.closest("tbody"))!);
  }

  it("更新の権限が無ければ、行を選んでも押せない", async () => {
    await renderWithSelectedRow(false);
    expect(screen.getByRole("button", { name: /メール一括送信 \(1件\)/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /出荷指示\/出庫を一括作成 \(1件\)/ })).toBeDisabled();
  });

  it("更新の権限があれば、行を選ぶと押せる", async () => {
    await renderWithSelectedRow(true);
    expect(screen.getByRole("button", { name: /メール一括送信 \(1件\)/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /出荷指示\/出庫を一括作成 \(1件\)/ })).toBeEnabled();
  });
});

// PERF-12: 選択はページをまたいで保持する。検索条件(状態の絞り込み)が変わると解除する
describe("SalesOrdersPage: ページをまたぐ選択", () => {
  const order1 = salesOrderRecordFixture({ id: "SO-1", title: "受注1", partnerId: "P-1", status: "APPROVED", totalAmount: 1000 });
  const order2 = salesOrderRecordFixture({ id: "SO-2", title: "受注2", partnerId: "P-1", status: "APPROVED", totalAmount: 2000 });

  let sentBulkBodies: { orderIds: string[] }[] = [];
  function mockOrdersFetch() {
    sentBulkBodies = [];
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url.toString(), "http://localhost");
      if (u.pathname === "/api/sales-orders/bulk-send-email") {
        sentBulkBodies.push(JSON.parse(String(init?.body)) as { orderIds: string[] });
        return jsonResponse({ message: "予約しました", results: [] });
      }
      if (u.pathname === "/api/sales-orders") {
        const page = Number(u.searchParams.get("page") ?? "1");
        return jsonResponse({
          data: page === 2 ? [order2] : [order1],
          pagination: { page, limit: 1, total: 2, totalPages: 2 },
        });
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchSpy);
    return fetchSpy;
  }

  async function renderPage() {
    mockUsePagePermissions.mockReturnValue({
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
      isSalesOrderWfEnabled: false,
      loading: false,
    });
    const Page = await importPage();
    // 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する(前のテストの一覧を使わない)
    render(<Page />, { wrapper: SwrTestWrapper });
  }

  const rowBoxes = () => screen.getAllByRole("checkbox").filter((el) => el.closest("tbody"));

  it("1ページ目と2ページ目で選んだ受注を、まとめて一括メール送信する", async () => {
    mockOrdersFetch();
    vi.stubGlobal("confirm", vi.fn(() => true));
    await renderPage();
    await waitFor(() => expect(screen.getByText("SO-1")).toBeInTheDocument());

    fireEvent.click(rowBoxes()[0]);
    expect(screen.getByText("1件選択中")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    await waitFor(() => expect(screen.getByText("SO-2")).toBeInTheDocument());
    expect(screen.getByText("1件選択中")).toBeInTheDocument();

    fireEvent.click(rowBoxes()[0]);
    expect(screen.getByText("2件選択中")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /選択したデータをメール一括送信 \(2件\)/ }));
    await waitFor(() => {
      expect(sentBulkBodies.map((b) => [...b.orderIds].sort())).toEqual([["SO-1", "SO-2"]]);
    });
    await waitFor(() => expect(screen.queryByText(/件選択中/)).not.toBeInTheDocument());
  });

  it("検索条件(状態の絞り込み)を変えると、選択は解除される", async () => {
    mockOrdersFetch();
    await renderPage();
    await waitFor(() => expect(screen.getByText("SO-1")).toBeInTheDocument());

    fireEvent.click(rowBoxes()[0]);
    expect(screen.getByText("1件選択中")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "🟢 承認済み・確定" }));
    await waitFor(() => expect(screen.queryByText(/件選択中/)).not.toBeInTheDocument());
  });
});
