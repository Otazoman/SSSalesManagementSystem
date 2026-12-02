import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, waitFor, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import { SwrTestWrapper } from "../../../../_shared/data/swr-test-wrapper";
import { InTransitStockSection } from "./InTransitStockSection";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

// TSK-019: InTransitStockSection のテスト(無効時は取得しない・行が無い時は非表示・名称の引き当て・ロット表示・取得失敗時は非表示)
type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const rows = [
  {
    transferId: "TR-1",
    shippedDate: "2026-11-25T09:00:00.000Z",
    sourceWarehouseId: "WH-1",
    destinationWarehouseId: "WH-2",
    itemId: "ITEM-1",
    lotNumber: "LOT-7",
    quantity: 6,
  },
  {
    transferId: "TR-2",
    shippedDate: "2026-11-26T00:00:00.000Z",
    sourceWarehouseId: "WH-2",
    destinationWarehouseId: "WH-3",
    itemId: "ITEM-2",
    lotNumber: "NONE",
    quantity: 2,
  },
];

const warehouseName = (id: string) => `倉庫${id}`;
const productName = (id: string) => `品目${id}`;

describe("InTransitStockSection", () => {
  it("enabled=false の間は取得せず何も描画しない", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(
      <InTransitStockSection enabled={false} warehouseName={warehouseName} productName={productName} />,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe("");
  });

  it("輸送中の行が無ければ何も描画しない", async () => {
    const fetchMock = vi.fn<FetchFn>(async () => json([]));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(
      <InTransitStockSection enabled={true} warehouseName={warehouseName} productName={productName} />,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/stock-transfers/in-transit", expect.anything()));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(container.innerHTML).toBe("");
  });

  it("輸送中の行を移動元→移動先・出庫日(日付部分)つきで表示する", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json(rows)));
    render(<InTransitStockSection enabled={true} warehouseName={warehouseName} productName={productName} />);
    expect(await screen.findByText("TR-1")).toBeTruthy();
    expect(screen.getByText("🚚 輸送中の在庫(倉庫間移動。上の在庫数には含めていません)")).toBeTruthy();
    expect(screen.getByText("倉庫WH-1 → 倉庫WH-2")).toBeTruthy();
    expect(screen.getByText("2026-11-25")).toBeTruthy();
    expect(screen.getByText("6")).toBeTruthy();
  });

  it("ロットがNONEでない時だけロット番号を表示する", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json(rows)));
    render(<InTransitStockSection enabled={true} warehouseName={warehouseName} productName={productName} />);
    expect(await screen.findByText("(ロット LOT-7)")).toBeTruthy();
    expect(screen.getByText("品目ITEM-2")).toBeTruthy();
    expect(screen.queryByText(/ロット NONE/)).toBeNull();
  });

  it("取得に失敗したら何も描画しない", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json({ message: "失敗" }, 500)));
    const { container } = render(
      <InTransitStockSection enabled={true} warehouseName={warehouseName} productName={productName} />,
    );
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });
});
