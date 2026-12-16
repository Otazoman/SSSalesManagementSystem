import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, waitFor, fireEvent, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { purchaseOrderHeaderFixture } from "../_test-support/order-api-fixtures";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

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
    if (u.includes("/api/purchase-orders")) return jsonResponse(orders);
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

// TSK-008 段階3: 一括メール送信は、サーバーで更新の権限を確かめるため、画面でも更新の権限で出し分ける
// (選んだ件数が0件の時も無効になるため、行を1件選んだ状態で確かめる)
describe("PurchaseOrdersPage: 更新の権限とボタン", () => {
  async function renderWithSelectedRow(canUpdate: boolean) {
    mockUsePagePermissions.mockReturnValue({
      canCreate: true,
      canRead: true,
      canUpdate,
      canDelete: true,
      isPurchaseOrderWfEnabled: false,
      loading: false,
    });
    mockFetch([
      purchaseOrderHeaderFixture({
        id: "PO-1",
        title: "テスト発注",
        partnerId: "S-1",
        status: "APPROVED",
        totalAmount: 1000,
      }),
    ]);
    const Page = await importPage();
    render(<Page />);
    // 一覧の行の選択欄を押す(検索欄など、ほかのチェックボックスと取り違えないように)
    const rowCheckbox = await waitFor(() => {
      const el = screen.getAllByRole("checkbox").find((c) => c.closest("tbody"));
      expect(el).toBeDefined();
      return el!;
    });
    fireEvent.click(rowCheckbox);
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

// REQ-038: 発注の担当者(personEmployeeNumber)の既定値(一般ユーザーは自分の社員番号、システム管理者は空)
describe("PurchaseOrdersPage: REQ-038 発注担当者の既定値", () => {
  const purchaseOrderListUrls = (spy: ReturnType<typeof vi.fn>) =>
    spy.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/purchase-orders?"));

  async function renderAs(roleId: string) {
    mockUsePermissionContext.mockReturnValue({ user: { id: "user-1", employeeNumber: "E001", roleId } });
    mockUsePagePermissions.mockReturnValue({
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
      isPurchaseOrderWfEnabled: false,
      loading: false,
    });
    const spy = mockFetch([]);
    const Page = await importPage();
    render(<Page />);
    await waitFor(() => expect(purchaseOrderListUrls(spy).length).toBeGreaterThan(0));
    return spy;
  }

  it("一般ユーザー: 最初の一覧の依頼から自分の社員番号で絞る。担当者の「クリア」で外すと全員になる", async () => {
    const spy = await renderAs("user");
    const urls = purchaseOrderListUrls(spy);
    expect(urls[0]).toContain("personEmployeeNumber=E001");
    expect(urls.every((u) => u.includes("personEmployeeNumber=E001"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "クリア" }));
    await waitFor(() => expect(purchaseOrderListUrls(spy).at(-1)).not.toContain("personEmployeeNumber"));
  });

  it("一般ユーザー: 条件をクリアしても担当者は自分に戻る", async () => {
    await renderAs("user");
    fireEvent.change(screen.getByPlaceholderText("件名キーワード"), { target: { value: "テスト" } });
    fireEvent.click(screen.getByRole("button", { name: /条件をクリア/ }));
    await waitFor(() => expect(screen.getByPlaceholderText("件名キーワード")).toHaveValue(""));
    expect(screen.getByRole("button", { name: "クリア" })).toBeInTheDocument();
  });

  it("システム管理者: 最初は担当者で絞らず、条件をクリアしても空のまま", async () => {
    const spy = await renderAs("admin");
    expect(purchaseOrderListUrls(spy).some((u) => u.includes("personEmployeeNumber"))).toBe(false);
    fireEvent.change(screen.getByPlaceholderText("件名キーワード"), { target: { value: "テスト" } });
    fireEvent.click(screen.getByRole("button", { name: /条件をクリア/ }));
    await waitFor(() => expect(screen.getByPlaceholderText("件名キーワード")).toHaveValue(""));
    expect(screen.queryByRole("button", { name: "クリア" })).not.toBeInTheDocument();
    expect(purchaseOrderListUrls(spy).every((u) => !u.includes("personEmployeeNumber"))).toBe(true);
  });
});
