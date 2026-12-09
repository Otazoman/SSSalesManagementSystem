import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";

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

const CATEGORIES = [
  { code: "CAT-A", name: "分類A", sortOrder: 1, isActive: true, memo: null, itemCount: 2 },
  { code: "CAT-B", name: "分類B", sortOrder: 2, isActive: false, memo: "休止", itemCount: 0 },
];

const PRODUCTS = [
  { id: "ITEM-1", name: "品目1" },
  { id: "ITEM-2", name: "品目2" },
  { id: "ITEM-3", name: "部品3" },
];

interface MockOptions {
  categories?: unknown[];
  itemsOfA?: unknown[];
}

/** 分類の API のモック。呼ばれた URL・メソッド・本文を spy で確かめる */
function mockFetch(options: MockOptions = {}) {
  const spy = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    if (u === "/api/products") return jsonResponse(PRODUCTS);
    if (u.startsWith("/api/analytics/item-categories/CAT-A/items") && method === "GET") {
      return jsonResponse({ code: "CAT-A", name: "分類A", items: options.itemsOfA ?? [{ itemId: "ITEM-1", name: "品目1" }] });
    }
    if (u.startsWith("/api/analytics/item-categories/CAT-A/items") && method === "PUT") return jsonResponse({ success: true, message: "ok", count: 2 });
    if (u.startsWith("/api/analytics/item-categories/CAT-A") && method === "DELETE") return jsonResponse({ success: true, message: "ok" });
    if (u.startsWith("/api/analytics/item-categories") && method === "POST") return jsonResponse({ success: true, message: "ok" });
    if (u.startsWith("/api/analytics/item-categories?")) return jsonResponse(options.categories ?? CATEGORIES);
    if (u.startsWith("/api/analytics/item-categories/csv-download")) return new Response("x", { status: 200 });
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

const callsTo = (spy: ReturnType<typeof mockFetch>, method: string, prefix: string) =>
  spy.mock.calls.filter((c) => String(c[0]).startsWith(prefix) && ((c[1] as RequestInit | undefined)?.method ?? "GET") === method);

const ALL = { canRead: true, canCreate: true, canUpdate: true, canDelete: true, loading: false };

beforeEach(() => {
  mockUsePagePermissions.mockReturnValue(ALL);
  vi.stubGlobal("confirm", vi.fn(() => true));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("品目の分類(分析用)の画面", () => {
  it("参照の権限が無ければ、一覧を出さずに案内を出す", async () => {
    mockUsePagePermissions.mockReturnValue({ ...ALL, canRead: false });
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    expect(screen.queryByText("分類A")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("一覧(コード・名前・並び順・有効・品目数)を出す。既定では無効の分類は出さない", async () => {
    mockFetch({ categories: [CATEGORIES[0]] });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    expect(await screen.findByText("分類A")).toBeInTheDocument();
    expect(screen.getByText("CAT-A")).toBeInTheDocument();
    expect(screen.queryByText("分類B")).toBeNull();
  });

  it("無効の分類も表示するにすると、一覧を取り直す", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    expect(await screen.findByText("分類A")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "無効の分類も表示する" }));
    expect(await screen.findByText("分類B")).toBeInTheDocument();
    expect(spy.mock.calls.map((c) => String(c[0]))).toContain("/api/analytics/item-categories?includeInactive=true");
  });

  it("登録の権限が無ければ、新規登録のボタンを出さない", async () => {
    mockUsePagePermissions.mockReturnValue({ ...ALL, canCreate: false });
    mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    expect(screen.queryByRole("button", { name: /分類の新規登録/ })).toBeNull();
  });

  it("新規登録のモーダルから登録すると、POST の本文に分類コード・名前・並び順が入る", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    fireEvent.click(screen.getByRole("button", { name: /分類の新規登録/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("分類コード"), { target: { value: "NEW-1" } });
    fireEvent.change(within(dialog).getByLabelText("分類名"), { target: { value: "新分類" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "登録" }));
    await waitFor(() => expect(callsTo(spy, "POST", "/api/analytics/item-categories")).toHaveLength(1));
    const body = JSON.parse(String(callsTo(spy, "POST", "/api/analytics/item-categories")[0][1]?.body));
    expect(body).toMatchObject({ code: "NEW-1", name: "新分類", sortOrder: 0, isActive: true, memo: null });
  });

  it("分類を選ぶと、その品目を出す。検索で追加して保存すると、全体の一覧を PUT する", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[0]);
    const panel = await screen.findByRole("region", { name: "分類「分類A」の品目" });
    expect(within(panel).getByText("ITEM-1")).toBeInTheDocument();

    const save = within(panel).getByRole("button", { name: "紐づけを保存" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(within(panel).getByLabelText(/品目を探して追加/), { target: { value: "部品" } });
    fireEvent.click(within(panel).getByRole("button", { name: "追加" }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(callsTo(spy, "PUT", "/api/analytics/item-categories/CAT-A/items")).toHaveLength(1));
    const body = JSON.parse(String(callsTo(spy, "PUT", "/api/analytics/item-categories/CAT-A/items")[0][1]?.body));
    expect(body).toEqual({ itemIds: ["ITEM-1", "ITEM-3"] });
  });

  it("削除は確認してから DELETE する(確認を取り消せば送らない)", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    vi.stubGlobal("confirm", vi.fn(() => false));
    fireEvent.click(screen.getAllByRole("button", { name: "削除" })[0]);
    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(callsTo(spy, "DELETE", "/api/analytics/item-categories/CAT-A")).toHaveLength(0);
  });

  it("CSV の出力は分類・紐づけのそれぞれの URL を呼ぶ", async () => {
    const spy = mockFetch();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    const downloads = screen.getAllByRole("button", { name: "CSV ダウンロード" });
    fireEvent.click(downloads[0]);
    await waitFor(() => expect(spy.mock.calls.map((c) => String(c[0]))).toContain("/api/analytics/item-categories/csv-download"));
    // 1つ目の取得が終わってから、紐づけの CSV を取る
    await waitFor(() => expect(screen.getAllByRole("button", { name: "CSV ダウンロード" })[1]).not.toBeDisabled());
    fireEvent.click(screen.getAllByRole("button", { name: "CSV ダウンロード" })[1]);
    await waitFor(() =>
      expect(spy.mock.calls.map((c) => String(c[0]))).toContain("/api/analytics/item-categories/assignments/csv-download"),
    );
  });
});
