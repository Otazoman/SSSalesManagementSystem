import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { DealQuotePickerModal } from "./DealQuotePickerModal";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

// 商談に紐づける見積の選択画面。一覧は /api/quotes を取引先で絞って読み、選ぶと選択が切り替わる(閉じない)

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

const quoteRows = [
  { id: "QT-1", title: "導入見積", status: "APPROVED", quoteDate: "2026-09-02T00:00:00.000Z", totalAmount: 12000, partnerId: "P-1" },
  { id: "QT-2", title: null, status: "DRAFT", quoteDate: null, totalAmount: 500, partnerId: "P-1" },
];

function stubFetch() {
  const calls: string[] = [];
  const fetchSpy = vi.fn(async (url: string) => {
    calls.push(url);
    if (url.startsWith("/api/quotes?")) {
      return json({ data: quoteRows, pagination: { page: 1, limit: 20, total: 2, totalPages: 1 } });
    }
    return json([]);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderPicker(overrides: Partial<Parameters<typeof DealQuotePickerModal>[0]> = {}) {
  const props = {
    partnerId: "P-1",
    selectedIds: [] as string[],
    onToggle: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(
    <SwrTestWrapper>
      <DealQuotePickerModal {...props} />
    </SwrTestWrapper>,
  );
  return props;
}

describe("DealQuotePickerModal", () => {
  it("取引先で絞った見積一覧を、20件ずつ・見積日の新しい順で読む(状態では絞らない)", async () => {
    const calls = stubFetch();
    renderPicker({ partnerId: "P 1&x" });
    await screen.findByText("導入見積");
    const url = new URL(calls.find((c) => c.startsWith("/api/quotes?"))!, "http://localhost");
    expect(url.pathname).toBe("/api/quotes");
    expect(url.searchParams.get("partnerId")).toBe("P 1&x");
    expect(url.searchParams.get("page")).toBe("1");
    expect(url.searchParams.get("limit")).toBe("20");
    expect(url.searchParams.get("sortBy")).toBe("quoteDate,id");
    expect(url.searchParams.get("status")).toBeNull();
  });

  it("行に番号・件名(無ければ(件名なし))・日付・金額・状態の日本語名を出す", async () => {
    stubFetch();
    renderPicker();
    expect(await screen.findByText("導入見積")).toBeInTheDocument();
    expect(screen.getByText("(件名なし)")).toBeInTheDocument();
    expect(screen.getByText("2026-09-02")).toBeInTheDocument();
    expect(screen.getByText("¥12,000")).toBeInTheDocument();
    expect(screen.getByText(/🟢 承認済み/)).toBeInTheDocument();
    expect(screen.getByText(/⚪ 下書き/)).toBeInTheDocument();
  });

  it("行を選ぶと onToggle を見積の形で呼び、閉じない。説明で「もう一度選ぶと外れる」と案内する", async () => {
    stubFetch();
    const props = renderPicker();
    expect(screen.getByText(/もう一度選ぶと外れます/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /QT-1/ }));
    expect(props.onToggle).toHaveBeenCalledWith({
      id: "QT-1",
      title: "導入見積",
      status: "APPROVED",
      quoteDate: "2026-09-02",
      totalAmount: 12000,
    });
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("選択済みの見積には「(選択済み)」を出す", async () => {
    stubFetch();
    renderPicker({ selectedIds: ["QT-2"] });
    await screen.findByText("導入見積");
    expect(screen.getByText(/⚪ 下書き ・ \(選択済み\)/)).toBeInTheDocument();
    expect(screen.queryByText(/🟢 承認済み ・ \(選択済み\)/)).not.toBeInTheDocument();
  });

  it("検索語は keyword で送る", async () => {
    const calls = stubFetch();
    renderPicker();
    await screen.findByText("導入見積");
    fireEvent.change(screen.getByRole("textbox", { name: "番号または件名で検索" }), { target: { value: "QT-9" } });
    await waitFor(() =>
      expect(calls.some((c) => new URL(c, "http://localhost").searchParams.get("keyword") === "QT-9")).toBe(true),
    );
  });
});
