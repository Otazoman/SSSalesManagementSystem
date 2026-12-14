import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, waitFor, fireEvent, within, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { PurchaseRecognitionReceiptLinkSection } from "./PurchaseRecognitionReceiptLinkSection";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// 一覧 API は {data, pagination} で返す(1ページ20件)
function mockReceipts(list: unknown[]) {
  const spy = vi.fn(async () =>
    jsonResponse({ data: list, pagination: { page: 1, limit: 20, total: list.length, totalPages: list.length ? 1 : 0 } }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// BUG-162: 対象検収は一覧から選ぶ(複数可)。選んだ検収は選択済みとして並び、外すと取り除かれる
describe("PurchaseRecognitionReceiptLinkSection", () => {
  it("仕入先が未選択の場合は案内を表示し、APIを呼ばず、選ぶを押せない", () => {
    const spy = mockReceipts([]);

    render(<PurchaseRecognitionReceiptLinkSection partnerId="" selectedReceiptIds={[]} onChange={vi.fn()} />);

    expect(screen.getByText(/仕入先を選択すると/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "選ぶ" })).toBeDisabled();
    expect(spy).not.toHaveBeenCalled();
  });

  it("選ぶで一覧を開き、検収を選ぶと選択に加える(取引先で絞り、番号・日付・発注番号を出す)", async () => {
    const spy = mockReceipts([
      { id: "RCPT-1", receivedDate: "2026-09-09T00:00:00.000Z", orderId: "PO-1", partnerId: "P-1", supplierInvoiceNumber: "INV-77" },
    ]);
    const onChange = vi.fn();

    render(<PurchaseRecognitionReceiptLinkSection partnerId="P-1" selectedReceiptIds={[]} onChange={onChange} />);
    expect(screen.getByText("指定しない")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "選ぶ" }));
    const row = await screen.findByRole("button", { name: /RCPT-1/ });
    expect(within(row).getByText("2026-09-09")).toBeInTheDocument();
    expect(within(row).getByText(/発注 PO-1/)).toBeInTheDocument();
    expect(within(row).getByText(/請求書番号 INV-77/)).toBeInTheDocument();

    const listUrl = spy.mock.calls.map((c) => String((c as unknown[])[0])).find((u) => u.includes("/api/stock-receipts"));
    expect(listUrl).toContain("/api/stock-receipts?partnerId=P-1&status=APPROVED");

    fireEvent.click(row);
    expect(onChange).toHaveBeenCalledWith(["RCPT-1"]);
  });

  it("選択済みの検収は番号を出し、外すと選択から取り除かれる", () => {
    mockReceipts([]);
    const onChange = vi.fn();

    render(
      <PurchaseRecognitionReceiptLinkSection
        partnerId="P-1"
        selectedReceiptIds={["RCPT-1", "RCPT-2"]}
        onChange={onChange}
      />,
    );

    expect(screen.getByText("RCPT-1")).toBeInTheDocument();
    expect(screen.getByText("RCPT-2")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "外す" })[0]);
    expect(onChange).toHaveBeenCalledWith(["RCPT-2"]);
  });

  it("保存済みの紐づけが一覧に無くても、番号だけで選択状態を表示する", () => {
    mockReceipts([]);

    render(<PurchaseRecognitionReceiptLinkSection partnerId="P-1" selectedReceiptIds={["RCPT-OLD"]} onChange={vi.fn()} />);

    expect(screen.getByText("RCPT-OLD")).toBeInTheDocument();
  });

  it("一覧の取得に失敗した場合は、一覧の中にエラーを出す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "x" }, 500)));

    render(<PurchaseRecognitionReceiptLinkSection partnerId="P-1" selectedReceiptIds={[]} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "選ぶ" }));

    await waitFor(() => expect(screen.getByText(/⚠️/)).toBeInTheDocument());
  });
});
