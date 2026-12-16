import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import { ProductSearchSelect } from "./ProductSearchSelect";
import { PartnerSearchSelect } from "./PartnerSearchSelect";
import type { ProductListRow } from "../types/master-rows";
import { resetMasterRowBatchForTests } from "../hooks/master-row-batch";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function product(id: string, name: string): ProductListRow {
  return {
    id, name, isPurchased: true, isSales: true, isService: false, baseUnitCode: "pcs", taxCategoryCode: "T10",
    productBarcode: null, accountCode: null, supplierId: null, supplierPartNumber: null, memo: null,
    status: "active", standardSalesPrice: 100, standardPurchasePrice: 50, attachments: [],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

/** 親の画面に見立てた、値を持つ欄(選んだ値を value に戻す) */
function ProductHost({ initial = "", onChangeSpy, status }: { initial?: string; onChangeSpy?: (row: ProductListRow | null) => void; status?: "active" | "all" }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="product-select">品目</label>
      <ProductSearchSelect
        id="product-select"
        value={value}
        status={status}
        onChange={(row) => {
          onChangeSpy?.(row);
          setValue(row?.id ?? "");
        }}
      />
      <output data-testid="current-value">{value}</output>
    </>
  );
}

/** 一覧 API の応答(page/limit 付きは {data, pagination}) */
function listBody(rows: ProductListRow[], total = rows.length) {
  return { data: rows, pagination: { page: 1, limit: 20, total, totalPages: Math.ceil(total / 20) } };
}

/** 一覧 API(/api/products)への読み込みの URL を、呼ばれた順に返す */
function productListUrls(spy: { mock: { calls: unknown[][] } }): URL[] {
  return spy.mock.calls
    .map((c) => new URL(String(c[0]), "http://localhost"))
    .filter((u) => u.pathname === "/api/products");
}

function mockFetch(handler: (url: URL) => unknown) {
  const spy = vi.fn(async (input: RequestInfo | URL) => jsonResponse(handler(new URL(String(input), "http://localhost"))));
  vi.stubGlobal("fetch", spy);
  return spy;
}

describe("ProductSearchSelect(候補検索の欄)", () => {
  it("入力すると keyword・limit=20 の候補の一覧を読む(入力が止まってから1回だけ)", async () => {
    const fetchSpy = mockFetch((url) => {
      if (url.pathname === "/api/products") return listBody([product("ITEM-A", "品目A")]);
      return [];
    });
    const user = userEvent.setup();
    render(<ProductHost />, { wrapper: SwrTestWrapper });

    await user.type(screen.getByLabelText("品目"), "ITEM");

    await waitFor(() => expect(productListUrls(fetchSpy).filter((u) => u.searchParams.get("keyword") === "ITEM")).toHaveLength(1));
    expect(await screen.findByRole("option", { name: "ITEM-A 品目A" })).toBeInTheDocument();
    const typedCalls = productListUrls(fetchSpy).filter((u) => u.searchParams.get("keyword") === "ITEM");
    expect(typedCalls[0].searchParams.get("limit")).toBe("20");
    expect(typedCalls[0].searchParams.get("page")).toBe("1");
    expect(typedCalls[0].searchParams.get("status")).toBe("active");
  });

  it("キーボード(↓・Enter)で候補を選ぶと、onChange に行が渡り、値と表示が変わる", async () => {
    mockFetch((url) => (url.pathname === "/api/products" ? listBody([product("ITEM-A", "品目A"), product("ITEM-B", "品目B")]) : []));
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ProductHost onChangeSpy={onChange} />, { wrapper: SwrTestWrapper });

    const input = screen.getByLabelText("品目");
    await user.type(input, "ITEM");
    await screen.findByRole("option", { name: "ITEM-A 品目A" });
    await user.keyboard("{ArrowDown}{Enter}");

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: "ITEM-B" }));
    expect(screen.getByTestId("current-value")).toHaveTextContent("ITEM-B");
    expect(input).toHaveValue("ITEM-B 品目B");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("マウスのクリックで候補を選べる", async () => {
    mockFetch((url) => (url.pathname === "/api/products" ? listBody([product("ITEM-A", "品目A")]) : []));
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ProductHost onChangeSpy={onChange} />, { wrapper: SwrTestWrapper });

    await user.type(screen.getByLabelText("品目"), "ITEM");
    await user.click(await screen.findByRole("option", { name: "ITEM-A 品目A" }));

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: "ITEM-A" }));
    expect(screen.getByTestId("current-value")).toHaveTextContent("ITEM-A");
  });

  it("選択中の値は by-ids で名前を読んで表示する(同じ id は1回だけ読む)", async () => {
    const fetchSpy = mockFetch((url) => {
      if (url.pathname === "/api/products/by-ids") return [product("P-1", "初期の品目")];
      return [];
    });
    render(<ProductHost initial="P-1" />, { wrapper: SwrTestWrapper });

    expect(await screen.findByDisplayValue("P-1 初期の品目")).toBeInTheDocument();
    const byIdsCalls = fetchSpy.mock.calls.map((c) => String(c[0])).filter((u) => u.includes("/by-ids"));
    expect(byIdsCalls).toEqual(["/api/products/by-ids?ids=P-1"]);
  });

  it("クリアを押すと null が渡り、選択が消える", async () => {
    mockFetch((url) => (url.pathname === "/api/products/by-ids" ? [product("P-1", "初期の品目")] : []));
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ProductHost initial="P-1" onChangeSpy={onChange} />, { wrapper: SwrTestWrapper });

    await screen.findByDisplayValue("P-1 初期の品目");
    await user.click(screen.getByRole("button", { name: "クリア" }));

    expect(onChange).toHaveBeenCalledWith(null);
    expect(screen.getByTestId("current-value")).toHaveTextContent("");
    expect(screen.getByLabelText("品目")).toHaveValue("");
  });

  it("候補が無いと「該当なし」を出す", async () => {
    const fetchSpy = mockFetch((url) => (url.pathname === "/api/products" ? listBody([]) : []));
    const user = userEvent.setup();
    render(<ProductHost />, { wrapper: SwrTestWrapper });

    await user.type(screen.getByLabelText("品目"), "なし");
    await waitFor(() => expect(productListUrls(fetchSpy).some((u) => u.searchParams.get("keyword") === "なし")).toBe(true));
    expect(await screen.findByText("該当なし")).toBeInTheDocument();
  });

  it("総件数が取得した件数より多い時は「さらに表示」を出し、押すと次のページを追加する", async () => {
    const page1 = Array.from({ length: 20 }, (_, i) => product(`ITEM-${String(i).padStart(2, "0")}`, `品目${i}`));
    const page2 = Array.from({ length: 5 }, (_, i) => product(`ITEM-${String(i + 20).padStart(2, "0")}`, `品目${i + 20}`));
    const fetchSpy = mockFetch((url) => {
      if (url.pathname !== "/api/products") return [];
      if (url.searchParams.get("keyword") === "") return listBody([], 0);
      return url.searchParams.get("page") === "2" ? listBody(page2, 25) : listBody(page1, 25);
    });
    const user = userEvent.setup();
    render(<ProductHost />, { wrapper: SwrTestWrapper });

    await user.type(screen.getByLabelText("品目"), "ITEM");
    const listbox = screen.getByRole("listbox");
    await waitFor(() => expect(within(listbox).getAllByRole("option")).toHaveLength(20));
    expect(screen.getByText("全 25 件中 20 件を表示")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "さらに表示" }));

    await waitFor(() => expect(within(listbox).getAllByRole("option")).toHaveLength(25));
    const typedPages = productListUrls(fetchSpy)
      .filter((u) => u.searchParams.get("keyword") === "ITEM")
      .map((u) => u.searchParams.get("page"));
    expect(typedPages).toEqual(["1", "2"]);
    expect(screen.getByText("全 25 件中 25 件を表示")).toBeInTheDocument();
    // 全件を読んだので、ボタンは出さない
    expect(screen.queryByRole("button", { name: "さらに表示" })).not.toBeInTheDocument();
  });

  it("「さらに表示」は Tab で届き、読み込み中は「読み込み中…」を出す", async () => {
    const page1 = Array.from({ length: 20 }, (_, i) => product(`ITEM-${String(i).padStart(2, "0")}`, `品目${i}`));
    mockFetch((url) => {
      if (url.pathname !== "/api/products") return [];
      if (url.searchParams.get("keyword") === "") return listBody([], 0);
      return url.searchParams.get("page") === "2" ? listBody([product("ITEM-20", "品目20")], 21) : listBody(page1, 21);
    });
    const user = userEvent.setup();
    render(<ProductHost />, { wrapper: SwrTestWrapper });

    const input = screen.getByLabelText("品目");
    await user.type(input, "ITEM");
    const button = await screen.findByRole("button", { name: "さらに表示" });
    await user.tab();
    expect(button).toHaveFocus();
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(21));
    expect(screen.queryByRole("button", { name: "さらに表示" })).not.toBeInTheDocument();
  });

  it("キーワードを変えると、積み上げを捨てて1ページ目から読み直す", async () => {
    const page1 = Array.from({ length: 20 }, (_, i) => product(`ITEM-${String(i).padStart(2, "0")}`, `品目${i}`));
    const fetchSpy = mockFetch((url) => {
      if (url.pathname !== "/api/products") return [];
      const kw = url.searchParams.get("keyword");
      if (kw === "") return listBody([], 0);
      if (kw === "ITEMZ") return listBody([product("ITEMZ-1", "Z品目")], 1);
      return url.searchParams.get("page") === "2" ? listBody([product("ITEM-20", "品目20")], 21) : listBody(page1, 21);
    });
    const user = userEvent.setup();
    render(<ProductHost />, { wrapper: SwrTestWrapper });

    const input = screen.getByLabelText("品目");
    await user.type(input, "ITEM");
    await user.click(await screen.findByRole("button", { name: "さらに表示" }));
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(21));

    await user.type(input, "Z");
    await screen.findByRole("option", { name: "ITEMZ-1 Z品目" });
    expect(screen.queryByRole("option", { name: "ITEM-20 品目20" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(1);
    const zPages = productListUrls(fetchSpy)
      .filter((u) => u.searchParams.get("keyword") === "ITEMZ")
      .map((u) => u.searchParams.get("page"));
    expect(zPages).toEqual(["1"]);
  });

  it("欄にフォーカスすると、文字が空のまま1ページ目を読み、候補を出す(入力は不要)", async () => {
    const fetchSpy = mockFetch((url) => (url.pathname === "/api/products" ? listBody([product("ITEM-A", "品目A")]) : []));
    const user = userEvent.setup();
    render(<ProductHost />, { wrapper: SwrTestWrapper });

    await user.click(screen.getByLabelText("品目"));

    expect(await screen.findByRole("option", { name: "ITEM-A 品目A" })).toBeInTheDocument();
    const calls = productListUrls(fetchSpy);
    expect(calls).toHaveLength(1);
    expect(calls[0].searchParams.get("keyword")).toBe("");
    expect(calls[0].searchParams.get("page")).toBe("1");
    expect(calls[0].searchParams.get("limit")).toBe("20");
  });

  it("Escape で閉じた後は ↓ で空の文字の候補を開き直せる", async () => {
    mockFetch((url) => (url.pathname === "/api/products" ? listBody([product("ITEM-A", "品目A")]) : []));
    const user = userEvent.setup();
    render(<ProductHost />, { wrapper: SwrTestWrapper });

    await user.click(screen.getByLabelText("品目"));
    await screen.findByRole("option", { name: "ITEM-A 品目A" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("option", { name: "ITEM-A 品目A" })).toBeInTheDocument();
  });

  it("候補の取得に失敗すると、赤い文字で伝える", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ success: false, message: "失敗" }, 500)));
    const user = userEvent.setup();
    render(<ProductHost />, { wrapper: SwrTestWrapper });

    await user.type(screen.getByLabelText("品目"), "ITEM");
    expect(await screen.findByText("候補の取得に失敗しました")).toHaveClass("text-red-700");
  });

  it("Escape で候補を閉じ、選んでいない時は元の名前に戻る", async () => {
    mockFetch((url) => (url.pathname === "/api/products/by-ids" ? [product("P-1", "初期の品目")] : url.pathname === "/api/products" ? listBody([product("ITEM-A", "品目A")]) : []));
    const user = userEvent.setup();
    render(<ProductHost initial="P-1" />, { wrapper: SwrTestWrapper });

    const input = await screen.findByDisplayValue("P-1 初期の品目");
    await user.click(input);
    await user.type(input, "ITEM");
    await screen.findByRole("option", { name: "ITEM-A 品目A" });
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(input).toHaveValue("P-1 初期の品目");
  });
});

function PartnerHost({ onChangeSpy }: { onChangeSpy?: (id: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <>
      <label htmlFor="partner-select">取引先</label>
      <PartnerSearchSelect
        id="partner-select"
        value={value}
        onChange={(row) => {
          setValue(row?.id ?? "");
          onChangeSpy?.(row?.id ?? "");
        }}
      />
    </>
  );
}

describe("PartnerSearchSelect(取引先の候補検索)", () => {
  it("既定の種別は CUSTOMER・BOTH、状態は active・temporary(停止中は statuses で外す)", async () => {
    const fetchSpy = mockFetch((url) => {
      if (url.pathname === "/api/partners") return [{ id: "C-1", name: "得意先", type: "CUSTOMER", status: "active" }];
      return [];
    });
    const user = userEvent.setup();
    render(<PartnerHost />, { wrapper: SwrTestWrapper });

    await user.type(screen.getByLabelText("取引先"), "得意");
    // 入力の前に、空の文字の読み込み(欄を開いた時)もあるため、入力した文字の読み込みを待って確かめる
    await waitFor(() =>
      expect(
        fetchSpy.mock.calls.some((c) => new URL(String(c[0]), "http://localhost").searchParams.get("keyword") === "得意"),
      ).toBe(true),
    );
    const listbox = screen.getByRole("listbox");
    await waitFor(() => expect(within(listbox).getAllByRole("option")).toHaveLength(1));
    expect(within(listbox).getAllByRole("option").map((o) => o.textContent)).toEqual(["C-1 得意先"]);

    const url = fetchSpy.mock.calls
      .map((c) => new URL(String(c[0]), "http://localhost"))
      .find((u) => u.pathname === "/api/partners" && u.searchParams.get("keyword") === "得意");
    expect(url).toBeDefined();
    if (!url) return;
    expect(url.searchParams.get("types")).toBe("CUSTOMER,BOTH");
    expect(url.searchParams.get("statuses")).toBe("active,temporary");
    expect(url.searchParams.get("status")).toBeNull();
    expect(url.searchParams.get("keyword")).toBe("得意");
  });
});

/** 必須の欄を、form の中に置いた親(選んだ値を value に戻す) */
function RequiredProductForm({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <form aria-label="品目フォーム" onSubmit={(e) => e.preventDefault()}>
      <label htmlFor="required-product">品目</label>
      <ProductSearchSelect id="required-product" value={value} required onChange={(row) => setValue(row?.id ?? "")} />
      <output data-testid="current-value">{value}</output>
    </form>
  );
}

describe("MasterSearchSelect の必須(required は選んだ値で判定する)", () => {
  it("候補を選ばずに文字を入力すると、form は無効。欄から出ると文字は元(未選択なら空)に戻り、無効のまま", async () => {
    mockFetch((url) => (url.pathname === "/api/products" ? listBody([product("ITEM-A", "品目A")]) : []));
    const user = userEvent.setup();
    render(<RequiredProductForm />, { wrapper: SwrTestWrapper });

    const input = screen.getByLabelText("品目") as HTMLInputElement;
    const form = input.closest("form") as HTMLFormElement;
    expect(form.checkValidity()).toBe(false);

    await user.type(input, "ITEM");
    await screen.findByRole("option", { name: "ITEM-A 品目A" });
    expect(input).toHaveValue("ITEM");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.validity.customError).toBe(true);
    expect(form.checkValidity()).toBe(false);

    await user.tab();
    expect(input).toHaveValue("");
    expect(screen.getByTestId("current-value")).toHaveTextContent("");
    expect(form.checkValidity()).toBe(false);
    expect(input.validationMessage).toBe("候補から選んでください");
  });

  it("候補を選ぶと値が入り、form は有効になる", async () => {
    mockFetch((url) => (url.pathname === "/api/products" ? listBody([product("ITEM-A", "品目A")]) : []));
    const user = userEvent.setup();
    render(<RequiredProductForm />, { wrapper: SwrTestWrapper });

    const input = screen.getByLabelText("品目") as HTMLInputElement;
    const form = input.closest("form") as HTMLFormElement;
    await user.type(input, "ITEM");
    await user.click(await screen.findByRole("option", { name: "ITEM-A 品目A" }));

    expect(screen.getByTestId("current-value")).toHaveTextContent("ITEM-A");
    expect(input).toHaveValue("ITEM-A 品目A");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(form.checkValidity()).toBe(true);
  });

  it("選択中の値があっても、文字を入力している間は無効。欄から出ると選んでいた名前に戻り、有効に戻る(値は変わらない)", async () => {
    mockFetch((url) => {
      if (url.pathname === "/api/products/by-ids") return [product("P-1", "初期の品目")];
      if (url.pathname === "/api/products") return listBody([product("ITEM-A", "品目A")]);
      return [];
    });
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <form aria-label="品目フォーム">
        <label htmlFor="required-product">品目</label>
        <ProductSearchSelect id="required-product" value="P-1" required onChange={onChange} />
      </form>,
      { wrapper: SwrTestWrapper },
    );

    const input = (await screen.findByDisplayValue("P-1 初期の品目")) as HTMLInputElement;
    const form = input.closest("form") as HTMLFormElement;
    expect(form.checkValidity()).toBe(true);

    await user.click(input);
    await user.type(input, "ITEM");
    await screen.findByRole("option", { name: "ITEM-A 品目A" });
    expect(form.checkValidity()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();

    await user.tab();
    expect(input).toHaveValue("P-1 初期の品目");
    expect(form.checkValidity()).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });
});
