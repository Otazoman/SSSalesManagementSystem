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
// 一覧 API は {data, pagination} で返す(1ページ20件)
function paged(items: unknown[]) {
  return json({ data: items, pagination: { page: 1, limit: 20, total: items.length, totalPages: items.length ? 1 : 0 } });
}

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
    const fetchMock = vi.fn<FetchFn>(async () => paged(orders));
    vi.stubGlobal("fetch", fetchMock);
    render(<PurchaseOrderPickerModal onClose={() => {}} onSelect={() => {}} />);
    expect(await screen.findByText("春の補充")).toBeTruthy();
    expect(screen.getByText("(件名なし)")).toBeTruthy();
    expect(screen.getByText("¥12,000")).toBeTruthy();
    // 取引先名の読み込みも同じ fetch を通るため、発注の一覧の呼び出しを探す
    const listUrl = fetchMock.mock.calls.map((c) => String(c[0])).find((u) => u.includes("/api/purchase-orders"));
    expect(listUrl).toContain("/api/purchase-orders?status=APPROVED");
    expect(listUrl).toContain("page=1");
    expect(listUrl).toContain("limit=20");
  });

  it("検索語を入力すると、待ってから keyword を付けて再取得し、1ページ目に戻す", async () => {
    const fetchMock = vi.fn<FetchFn>(async () => paged([orders[0]]));
    vi.stubGlobal("fetch", fetchMock);
    render(<PurchaseOrderPickerModal onClose={() => {}} onSelect={() => {}} />);
    await screen.findByText("春の補充");

    fireEvent.change(screen.getByPlaceholderText("番号または件名で検索"), { target: { value: "春 補充" } });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls
          .map((c) => new URL(String(c[0]), "http://localhost").searchParams)
          .some((params) => params.get("keyword") === "春 補充" && params.get("page") === "1"),
      ).toBe(true),
    );
  });

  it("承認済みの発注が無ければ案内を出す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => paged([])));
    render(<PurchaseOrderPickerModal onClose={() => {}} onSelect={() => {}} />);
    expect(await screen.findByText("該当するデータはありません")).toBeTruthy();
  });

  it("発注をクリックすると、その発注IDをonSelectに渡す", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => paged(orders)));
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
