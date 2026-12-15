import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { render, screen, waitFor, fireEvent, within, act } from "@testing-library/react";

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

/** 品目の検索(keyword の部分一致・page/limit で区切る)。応答は一覧 API と同じ {data, pagination} の形 */
function searchProducts(url: string, products: Array<{ id: string; name: string }> = PRODUCTS) {
  const params = new URL(url, "http://localhost").searchParams;
  const keyword = params.get("keyword") ?? "";
  const page = Number(params.get("page") ?? "1");
  const limit = Number(params.get("limit") ?? "20");
  const hit = products.filter((p) => p.id.includes(keyword) || p.name.includes(keyword));
  return { data: hit.slice((page - 1) * limit, page * limit), pagination: { total: hit.length, page, limit } };
}

interface MockOptions {
  categories?: unknown[];
  itemsOfA?: unknown[];
}

/** 分類の API のモック。呼ばれた URL・メソッド・本文を spy で確かめる */
function mockFetch(options: MockOptions = {}) {
  const spy = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    if (u.startsWith("/api/products?")) return jsonResponse(searchProducts(u));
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
    fireEvent.click(await within(panel).findByRole("button", { name: "追加" }));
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

// ---- 分類の選び直し・読み込みの失敗・古い応答(BUG-146) ----

/** 後から resolve する Promise(応答の届く順番を、テストで決める) */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** 紐づけの応答を、分類ごとに決める。分類の一覧は両方とも有効にする */
function fetchWithItems(getItems: (code: string, method: string) => Promise<Response>) {
  const spy = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    if (u.startsWith("/api/products?")) return jsonResponse(searchProducts(u));
    const m = u.match(/^\/api\/analytics\/item-categories\/([^/?]+)\/items$/);
    if (m) return getItems(decodeURIComponent(m[1]), method);
    if (u.startsWith("/api/analytics/item-categories?")) return jsonResponse([CATEGORIES[0], { ...CATEGORIES[1], isActive: true }]);
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

const itemsBody = (code: string, items: Array<[string, string]>) =>
  jsonResponse({ code, name: code, items: items.map(([itemId, name]) => ({ itemId, name })) });

const okPut = () => jsonResponse({ success: true, message: "ok", count: 0 });

/** 応答の処理が終わるまで待つ */
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));

const panelOf = (name: string) => screen.findByRole("region", { name: `分類「${name}」の品目` });

describe("分類の選び直し・読み込みの失敗(BUG-146)", () => {
  it("先に選んだ分類 A の応答が後から届いても、選び直した分類 B の品目を上書きせず、保存は B の一覧を送る", async () => {
    const a = deferred<Response>();
    const spy = fetchWithItems((code, method) => {
      if (method === "PUT") return Promise.resolve(okPut());
      if (code === "CAT-A") return a.promise;
      return Promise.resolve(itemsBody("CAT-B", [["ITEM-2", "品目2"]]));
    });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[0]); // A(応答待ち)
    fireEvent.click(screen.getByRole("button", { name: "品目を編集" })); // B

    const panel = await panelOf("分類B");
    expect(await within(panel).findByText("ITEM-2")).toBeInTheDocument();

    await act(async () => {
      a.resolve(itemsBody("CAT-A", [["ITEM-1", "品目1"]]));
    });
    await flush();
    expect(within(panel).getByText("ITEM-2")).toBeInTheDocument();
    // ITEM-1 は A の品目。候補(品目マスタの検索)には出てよいが、B の一覧(件数 1)には入らない
    expect(within(panel).getByText("1 件")).toBeInTheDocument();

    fireEvent.change(within(panel).getByLabelText(/品目を探して追加/), { target: { value: "部品" } });
    fireEvent.click(await within(panel).findByRole("button", { name: "追加" }));
    fireEvent.click(within(panel).getByRole("button", { name: "紐づけを保存" }));

    await waitFor(() => expect(callsTo(spy, "PUT", "/api/analytics/item-categories/CAT-B/items")).toHaveLength(1));
    expect(callsTo(spy, "PUT", "/api/analytics/item-categories/CAT-A/items")).toHaveLength(0);
    const body = JSON.parse(String(callsTo(spy, "PUT", "/api/analytics/item-categories/CAT-B/items")[0][1]?.body));
    expect(body).toEqual({ itemIds: ["ITEM-2", "ITEM-3"] });
  });

  it("先に選んだ分類 A の失敗が後から届いても、選び直した分類 B の表示に影響しない", async () => {
    const a = deferred<Response>();
    fetchWithItems((code, method) => {
      if (method === "PUT") return Promise.resolve(okPut());
      if (code === "CAT-A") return a.promise;
      return Promise.resolve(itemsBody("CAT-B", [["ITEM-2", "品目2"]]));
    });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "品目を編集" }));
    const panel = await panelOf("分類B");
    expect(await within(panel).findByText("ITEM-2")).toBeInTheDocument();

    await act(async () => {
      a.resolve(jsonResponse({ success: false, message: "A の取得に失敗" }, 500));
    });
    await flush();
    expect(screen.queryByText("A の取得に失敗")).toBeNull();
    expect(within(panel).getByText("ITEM-2")).toBeInTheDocument();
  });

  it("読み込みの最中は、前の分類の品目を出さず、保存と追加・外すをさせない", async () => {
    const b = deferred<Response>();
    fetchWithItems((code) => (code === "CAT-B" ? b.promise : Promise.resolve(itemsBody("CAT-A", [["ITEM-1", "品目1"]]))));
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[0]);
    const panelA = await panelOf("分類A");
    expect(await within(panelA).findByText("ITEM-1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "品目を編集" }));
    const panel = await panelOf("分類B");
    expect(within(panel).getByText("読み込み中…")).toBeInTheDocument();
    expect(within(panel).queryByText("ITEM-1")).toBeNull();
    expect(within(panel).queryByLabelText(/品目を探して追加/)).toBeNull();
    expect((within(panel).getByRole("button", { name: "紐づけを保存" }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      b.resolve(itemsBody("CAT-B", [["ITEM-2", "品目2"]]));
    });
    expect(await within(panel).findByText("ITEM-2")).toBeInTheDocument();
  });

  it("読み込みに失敗したら、エラーを出し、前の分類の品目を出さず、保存できない。もう一度押すと読み直せる", async () => {
    let failA = true;
    const spy = fetchWithItems((code, method) => {
      if (method === "PUT") return Promise.resolve(okPut());
      if (code === "CAT-A") {
        return Promise.resolve(
          failA ? jsonResponse({ success: false, message: "紐づけを取れませんでした" }, 500) : itemsBody("CAT-A", [["ITEM-1", "品目1"]]),
        );
      }
      return Promise.resolve(itemsBody("CAT-B", [["ITEM-2", "品目2"]]));
    });
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    // まず B を読み、その後 A の読み込みに失敗させる
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[1]);
    expect(await screen.findByText("ITEM-2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "品目を編集" }));

    expect(await screen.findByText("紐づけを取れませんでした")).toBeInTheDocument();
    const panel = await panelOf("分類A");
    expect(within(panel).queryByText("ITEM-2")).toBeNull();
    expect(within(panel).queryByLabelText(/品目を探して追加/)).toBeNull();
    expect((within(panel).getByRole("button", { name: "紐づけを保存" }) as HTMLButtonElement).disabled).toBe(true);

    // 読み直す(A の「品目を編集中」のボタンを押す)
    failA = false;
    fireEvent.click(screen.getByRole("button", { name: "品目を編集中" }));
    expect(await within(panel).findByText("ITEM-1")).toBeInTheDocument();
    expect(screen.queryByText("紐づけを取れませんでした")).toBeNull();
    expect(callsTo(spy, "GET", "/api/analytics/item-categories/CAT-A/items")).toHaveLength(2);
    expect((within(panel).getByRole("button", { name: "紐づけを保存" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("読み込みの最中に閉じると、遅れて届いた応答は反映せず、読み込み中の表示も残さない", async () => {
    const a = deferred<Response>();
    fetchWithItems((code) => (code === "CAT-A" ? a.promise : Promise.resolve(itemsBody("CAT-B", [["ITEM-2", "品目2"]]))));
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[0]);
    const panel = await panelOf("分類A");
    expect(within(panel).getByText("読み込み中…")).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "閉じる" }));
    expect(screen.queryByRole("region", { name: "分類「分類A」の品目" })).toBeNull();

    await act(async () => {
      a.resolve(jsonResponse({ success: false, message: "遅れた失敗" }, 500));
    });
    await flush();
    expect(screen.queryByText("遅れた失敗")).toBeNull();
    expect(screen.queryByRole("region", { name: "分類「分類A」の品目" })).toBeNull();

    // 次の選択は、読み込み中の表示のまま止まらない(B の行は2つ目)
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[1]);
    const panelB = await panelOf("分類B");
    expect(await within(panelB).findByText("ITEM-2")).toBeInTheDocument();
    expect(within(panelB).queryByText("読み込み中…")).toBeNull();
  });
});

// ---- 品目の候補(空の入力・さらに表示・入力のやり直し) ----

const MANY_PRODUCTS = Array.from({ length: 45 }, (_, i) => ({ id: `P-${String(i + 1).padStart(3, "0")}`, name: `品目${i + 1}` }));

/** 分類 A は品目が空。品目の検索は MANY_PRODUCTS を返す */
function fetchWithManyProducts() {
  const spy = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    if (u.startsWith("/api/products?")) return jsonResponse(searchProducts(u, MANY_PRODUCTS));
    if (u.startsWith("/api/analytics/item-categories/CAT-A/items") && method === "GET") return itemsBody("CAT-A", []);
    if (u.startsWith("/api/analytics/item-categories?")) return jsonResponse([CATEGORIES[0]]);
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

/** 品目の検索の呼び出し(keyword・page)を順に返す */
const productSearchParams = (spy: ReturnType<typeof mockFetch>) =>
  callsTo(spy, "GET", "/api/products?").map((c) => new URL(String(c[0]), "http://localhost").searchParams);

describe("品目を探して追加の候補(品目マスタの検索)", () => {
  it("入力が空でも、品目マスタの先頭20件を出す(keyword は空・page 1)", async () => {
    const spy = fetchWithManyProducts();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[0]);
    const panel = await panelOf("分類A");
    expect(await within(panel).findByText("P-001")).toBeInTheDocument();
    expect(within(panel).getByText("P-020")).toBeInTheDocument();
    expect(within(panel).queryByText("P-021")).toBeNull();
    expect(within(panel).getByText("全 45 件中 20 件を表示")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "さらに表示" })).toBeInTheDocument();

    const params = productSearchParams(spy);
    expect(params).toHaveLength(1);
    expect(params[0].get("keyword")).toBe("");
    expect(params[0].get("page")).toBe("1");
    expect(params[0].get("status")).toBe("all");
  });

  it("「さらに表示」で次の20件を足す(page 2 を読む)", async () => {
    const spy = fetchWithManyProducts();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[0]);
    const panel = await panelOf("分類A");
    expect(await within(panel).findByText("P-001")).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "さらに表示" }));
    expect(await within(panel).findByText("P-021")).toBeInTheDocument();
    expect(within(panel).getByText("P-001")).toBeInTheDocument();
    expect(within(panel).getByText("P-040")).toBeInTheDocument();
    expect(within(panel).queryByText("P-041")).toBeNull();
    expect(within(panel).getByText("全 45 件中 40 件を表示")).toBeInTheDocument();
    expect(productSearchParams(spy).map((p) => p.get("page"))).toEqual(["1", "2"]);
  });

  it("入力すると page 1 から読み直し、積み上げは捨てる", async () => {
    const spy = fetchWithManyProducts();
    const Page = await importPage();
    render(<Page />, { wrapper: SwrTestWrapper });
    await screen.findByText("分類A");
    fireEvent.click(screen.getAllByRole("button", { name: "品目を編集" })[0]);
    const panel = await panelOf("分類A");
    expect(await within(panel).findByText("P-001")).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "さらに表示" }));
    expect(await within(panel).findByText("P-021")).toBeInTheDocument();

    fireEvent.change(within(panel).getByLabelText(/品目を探して追加/), { target: { value: "品目1" } });
    // 「品目1」に一致するのは 品目1 と 品目10〜19 の11件
    expect(await within(panel).findByText("P-010")).toBeInTheDocument();
    expect(within(panel).queryByText("P-021")).toBeNull();
    expect(within(panel).getByText("全 11 件中 11 件を表示")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "さらに表示" })).toBeNull();

    const params = productSearchParams(spy);
    const last = params[params.length - 1];
    expect(last.get("keyword")).toBe("品目1");
    expect(last.get("page")).toBe("1");
  });
});
