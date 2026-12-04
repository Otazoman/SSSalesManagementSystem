import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { PurchaseOrderPickerModal } from "./PurchaseOrderPickerModal";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

// TSK-019: PurchaseOrderPickerModal のテスト(承認済みの発注だけを取得・件名検索の送信・空表示・選択時の通知)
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

const orders = [
  { id: "PO-2026-0001", title: "春の補充", partnerId: "SUP-1", totalAmount: 12000 },
  { id: "PO-2026-0002", title: null, partnerId: "SUP-2", totalAmount: 3400 },
];

describe("PurchaseOrderPickerModal", () => {
  it("初期表示では承認済みの発注だけを取得し、件名なしは「(件名なし)」と出す", async () => {
    const fetchMock = vi.fn<FetchFn>(async () => json({ data: orders }));
    vi.stubGlobal("fetch", fetchMock);
    render(<PurchaseOrderPickerModal onClose={() => {}} onSelect={() => {}} />);
    expect(await screen.findByText("春の補充")).toBeTruthy();
    expect(screen.getByText("(件名なし)")).toBeTruthy();
    expect(screen.getByText("¥12,000")).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/purchase-orders?status=APPROVED");
  });

  it("件名で入力すると、待ってから title を付けて再取得する", async () => {
    const fetchMock = vi.fn<FetchFn>(async () => json([orders[0]]));
    vi.stubGlobal("fetch", fetchMock);
    render(<PurchaseOrderPickerModal onClose={() => {}} onSelect={() => {}} />);
    await screen.findByText("春の補充");

    fireEvent.change(screen.getByPlaceholderText("件名で絞り込み検索..."), { target: { value: "春 補充" } });
    await waitFor(() =>
      expect(fetchMock.mock.calls.map((c) => String(c[0]))).toContain(
        "/api/purchase-orders?status=APPROVED&title=%E6%98%A5%20%E8%A3%9C%E5%85%85",
      ),
    );
  });

  it("承認済みの発注が無ければ案内を出す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json({ data: [] })));
    render(<PurchaseOrderPickerModal onClose={() => {}} onSelect={() => {}} />);
    expect(await screen.findByText("承認済みの発注が見つかりません。")).toBeTruthy();
  });

  it("発注をクリックすると、その発注IDをonSelectに渡す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json({ data: orders })));
    const onSelect = vi.fn();
    render(<PurchaseOrderPickerModal onClose={() => {}} onSelect={onSelect} />);
    fireEvent.click(await screen.findByRole("button", { name: /PO-2026-0002/ }));
    expect(onSelect).toHaveBeenCalledWith("PO-2026-0002");
  });

  it("取得に失敗したらそのmessageを表示する", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json({ message: "発注の取得に失敗しました" }, 500)));
    render(<PurchaseOrderPickerModal onClose={() => {}} onSelect={() => {}} />);
    expect(await screen.findByText(/発注の取得に失敗しました/)).toBeTruthy();
  });
});
