import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { StockReservationsModal } from "./StockReservationsModal";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

// TSK-019: StockReservationsModal のテスト(品目IDのURLエンコード付き取得・見出しの名称/ID切替・引当行の表示・空/エラー時の案内)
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

describe("StockReservationsModal", () => {
  it("品目IDをエンコードして引当中の受注を取得し、行を表示する", async () => {
    const fetchMock = vi.fn<FetchFn>(async () => json([
        { salesOrderId: "SO-1", salesOrderTitle: null, partnerName: "得意先A", warehouseId: "WH-1", reservedQuantity: 5 },
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<StockReservationsModal itemId="ITEM/1" itemName="ボルトA" onClose={() => {}} />);

    expect(await screen.findByText("SO-1")).toBeTruthy();
    expect(screen.getByText("得意先A")).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/sales-orders/reservations/ITEM%2F1");
  });

  it("見出しは品目名があれば名称を、無ければ品目IDを括弧で出す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json([])));
    const { unmount } = render(<StockReservationsModal itemId="ITEM-1" itemName="ボルトA" onClose={() => {}} />);
    expect(screen.getByText("🔒 引当中の受注 (ボルトA)")).toBeTruthy();
    await screen.findByText("この品目を引き当てている受注はありません。");
    unmount();

    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json([])));
    render(<StockReservationsModal itemId="ITEM-9" itemName={null} onClose={() => {}} />);
    expect(screen.getByText("🔒 引当中の受注 (ITEM-9)")).toBeTruthy();
    await screen.findByText("この品目を引き当てている受注はありません。");
  });

  it("引当が無い品目では案内を出す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json([])));
    render(<StockReservationsModal itemId="ITEM-1" onClose={() => {}} />);
    expect(await screen.findByText("この品目を引き当てている受注はありません。")).toBeTruthy();
  });

  it("得意先名が無い行は「-」を表示する", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<FetchFn>(async () => json([{ salesOrderId: "SO-2", salesOrderTitle: null, partnerName: null, warehouseId: "WH-2", reservedQuantity: 1 }]),
      ),
    );
    render(<StockReservationsModal itemId="ITEM-1" onClose={() => {}} />);
    expect(await screen.findByText("SO-2")).toBeTruthy();
    expect(screen.getByText("-")).toBeTruthy();
  });

  it("取得に失敗したらエラーメッセージを表示する", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json({ message: "権限がありません" }, 403)));
    render(<StockReservationsModal itemId="ITEM-1" onClose={() => {}} />);
    expect(await screen.findByText(/権限がありません/)).toBeTruthy();
  });
});
