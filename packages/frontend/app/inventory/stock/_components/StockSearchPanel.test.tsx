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
const locations = [{ id: "LOC-1", warehouseId: "WH-1", name: "A-01", status: "active" }];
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
    return json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPanel(overrides: Partial<Parameters<typeof StockSearchPanel>[0]> = {}) {
  const props = {
    warehouses,
    locations,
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
  it("倉庫・ロケーションは「ID (名称)」の形で表示し、先頭に「すべて」を置く。品目は検索欄にする", () => {
    stubProductFetch();
    renderPanel();
    expect(screen.getByRole("option", { name: "WH-1 (本社倉庫)" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "LOC-1 (A-01)" })).toBeTruthy();
    expect(screen.getAllByRole("option", { name: "すべて" })).toHaveLength(2);
    expect(screen.getByPlaceholderText("すべて(コード・名前で検索)")).toBeTruthy();
  });

  it("倉庫・ロケーションの変更をそれぞれのセッターへ渡し、品目は候補から選んだ id を渡す", async () => {
    const fetchMock = stubProductFetch();
    const props = renderPanel();
    const [warehouseSelect, locationSelect] = screen.getAllByRole("combobox").slice(0, 2) as HTMLSelectElement[];

    fireEvent.change(warehouseSelect, { target: { value: "WH-2" } });
    expect(props.setWarehouseId).toHaveBeenCalledWith("WH-2");

    fireEvent.change(locationSelect, { target: { value: "LOC-1" } });
    expect(props.setLocationId).toHaveBeenCalledWith("LOC-1");

    fireEvent.change(screen.getByLabelText("品目"), { target: { value: "ボルト" } });
    fireEvent.click(await screen.findByRole("option", { name: /ボルトA/ }));
    expect(props.setItemId).toHaveBeenCalledWith("ITEM-1");
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/products?") && String(u).includes("keyword="))).toBe(true);
  });

  it("渡された値を選択状態として表示する(品目は id から名前を引いて出す)", async () => {
    stubProductFetch();
    renderPanel({ warehouseId: "WH-1", locationId: "LOC-1", itemId: "ITEM-1" });
    expect((screen.getAllByRole("combobox")[0] as HTMLSelectElement).value).toBe("WH-1");
    expect((screen.getAllByRole("combobox")[1] as HTMLSelectElement).value).toBe("LOC-1");
    await waitFor(() => expect((screen.getByLabelText("品目") as HTMLInputElement).value).toBe("ITEM-1 ボルトA"));
  });

  it("条件をクリアを押すと onClear を呼ぶ", () => {
    stubProductFetch();
    const props = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect(props.onClear).toHaveBeenCalledTimes(1);
  });
});
