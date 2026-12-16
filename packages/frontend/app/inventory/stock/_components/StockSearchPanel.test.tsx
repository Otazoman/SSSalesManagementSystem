import { describe, it, expect, vi, afterEach } from "vitest";
import type React from "react";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { StockSearchPanel } from "./StockSearchPanel";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { byIdsBody } from "../../_test-support/master-lookup-fixtures";

// TSK-019: StockSearchPanel のテスト(選択肢の表示形式・各選択の変更通知・条件クリアの呼び出し)
// PERF-13: 品目は全件を読まず、候補検索(keyword)と id(by-ids)で引く
const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: SwrTestWrapper });

const warehouses = [
  { id: "WH-1", name: "本社倉庫", warehouseType: "NORMAL", status: "active" },
  { id: "WH-2", name: "第2倉庫", warehouseType: "NORMAL", status: "active" },
];
// PERF-15: ロケーションは全件を読まず、選んだ倉庫の中から候補検索(keyword・warehouseId)と id(by-ids)で引く
const locations = [
  { id: "LOC-1", warehouseId: "WH-1", name: "A-01", status: "active" },
  { id: "LOC-2", warehouseId: "WH-2", name: "B-01", status: "active" },
];
const products = [
  { id: "ITEM-1", name: "ボルトA", productBarcode: null, accountCode: null, baseUnitCode: "PCS", status: "active" },
];

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function stubProductFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/products/by-ids")) return json(byIdsBody(products, url));
    if (url.startsWith("/api/products?")) {
      return json({ data: products, pagination: { page: 1, limit: 20, total: products.length, totalPages: 1 } });
    }
    if (url.startsWith("/api/locations/by-ids")) return json(byIdsBody(locations, url));
    if (url.startsWith("/api/locations?")) {
      const keyword = new URL(url, "http://localhost").searchParams.get("keyword") ?? "";
      const rows = locations.filter((l) => l.name.includes(keyword) || l.id.includes(keyword));
      return json({ data: rows, pagination: { page: 1, limit: 20, total: rows.length, totalPages: 1 } });
    }
    return json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPanel(overrides: Partial<Parameters<typeof StockSearchPanel>[0]> = {}) {
  const props = {
    warehouses,
    warehouseId: "",
    setWarehouseId: vi.fn(),
    locationId: "",
    setLocationId: vi.fn(),
    itemId: "",
    setItemId: vi.fn(),
    onClear: vi.fn(),
    ...overrides,
  };
  render(<StockSearchPanel {...props} />);
  return props;
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

describe("StockSearchPanel", () => {
  it("倉庫は「ID (名称)」の形で選び、先頭に「すべて」を置く。品目は検索欄にする", () => {
    stubProductFetch();
    renderPanel();
    expect(screen.getByRole("option", { name: "WH-1 (本社倉庫)" })).toBeTruthy();
    expect(screen.getAllByRole("option", { name: "すべて" })).toHaveLength(1);
    expect(screen.getByPlaceholderText("すべて(コード・名前で検索)")).toBeTruthy();
  });

  it("倉庫を選ぶまでロケーションは選べず、倉庫を選ぶよう出す(ロケーションの一覧は読まない)", async () => {
    const fetchMock = stubProductFetch();
    renderPanel();
    expect(screen.getByLabelText("ロケーション")).toBeDisabled();
    expect(screen.getByPlaceholderText("先に倉庫を選んでください")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/locations"))).toBe(false);
  });

  it("倉庫の変更は setWarehouseId へ渡す。ロケーションは選んだ倉庫の中の候補から選び、id を setLocationId へ渡す", async () => {
    const fetchMock = stubProductFetch();
    const props = renderPanel({ warehouseId: "WH-1" });
    const warehouseSelect = screen.getAllByRole("combobox")[0] as HTMLSelectElement;

    fireEvent.change(warehouseSelect, { target: { value: "WH-2" } });
    expect(props.setWarehouseId).toHaveBeenCalledWith("WH-2");

    fireEvent.change(screen.getByLabelText("ロケーション"), { target: { value: "A" } });
    fireEvent.click(await screen.findByRole("option", { name: "A-01(LOC-1)" }));
    expect(props.setLocationId).toHaveBeenCalledWith("LOC-1");

    const locationSearch = fetchMock.mock.calls
      .map(([u]) => new URL(String(u), "http://localhost"))
      .filter((u) => u.pathname === "/api/locations" && u.searchParams.get("keyword") === "A");
    expect(locationSearch.length).toBeGreaterThan(0);
    expect(locationSearch.every((u) => u.searchParams.get("warehouseId") === "WH-1")).toBe(true);
  });

  it("品目は候補から選んだ id を渡す", async () => {
    const fetchMock = stubProductFetch();
    const props = renderPanel();

    fireEvent.change(screen.getByLabelText("品目"), { target: { value: "ボルト" } });
    fireEvent.click(await screen.findByRole("option", { name: /ボルトA/ }));
    expect(props.setItemId).toHaveBeenCalledWith("ITEM-1");
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/products?") && String(u).includes("keyword="))).toBe(true);
  });

  it("渡された値を選択状態として表示する(品目・ロケーションは id から名前を引いて出す)", async () => {
    stubProductFetch();
    renderPanel({ warehouseId: "WH-1", locationId: "LOC-1", itemId: "ITEM-1" });
    expect((screen.getAllByRole("combobox")[0] as HTMLSelectElement).value).toBe("WH-1");
    await waitFor(() => expect((screen.getByLabelText("ロケーション") as HTMLInputElement).value).toBe("A-01(LOC-1)"));
    await waitFor(() => expect((screen.getByLabelText("品目") as HTMLInputElement).value).toBe("ITEM-1 ボルトA"));
  });

  it("条件をクリアを押すと onClear を呼ぶ", () => {
    stubProductFetch();
    const props = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect(props.onClear).toHaveBeenCalledTimes(1);
  });
});
