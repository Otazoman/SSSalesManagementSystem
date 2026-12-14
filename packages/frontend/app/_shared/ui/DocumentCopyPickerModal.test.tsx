import { SwrTestWrapper } from "../data/swr-test-wrapper";
import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { DocumentCopyPickerModal } from "./DocumentCopyPickerModal";

const renderWithSwr = (ui: ReactElement) => render(ui, { wrapper: SwrTestWrapper });

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchSpy = vi.fn(async () =>
    jsonResponse({
      data: [{ id: "SO-1", title: "過去の受注", totalAmount: 5500, orderDate: "2026-10-01" }],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// 新規要望(2026-10-19): 見積・受注のヘッダーから過去の伝票を選んで複写する
describe("DocumentCopyPickerModal", () => {
  it("発注の再発注と同じく承認済みの伝票を一覧する", async () => {
    renderWithSwr(
      <DocumentCopyPickerModal
        title="📋 過去の受注から作成"
        listPath="/api/sales-orders"
        sortBy="orderDate"
        documentLabel="受注"
        onClose={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    expect(await screen.findByText("過去の受注")).toBeInTheDocument();
    // 取引先名の読み込みも同じ fetch を通るため、一覧の呼び出しを探す
    const url = fetchSpy.mock.calls.map(([u]) => u.toString()).find((u) => u.includes("/api/sales-orders")) ?? "";
    expect(url).toContain("/api/sales-orders?status=APPROVED");
    // BUG-162: 一覧は1ページ20件で読む(ページ・件数・並び順を必ず付ける)
    expect(url).toContain("page=1");
    expect(url).toContain("limit=20");
  });

  it("伝票を選ぶとそのIDで onSelect を呼び、モーダルを閉じる", async () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    renderWithSwr(
      <DocumentCopyPickerModal
        title="📋 過去の受注から作成"
        listPath="/api/sales-orders"
        sortBy="orderDate"
        documentLabel="受注"
        onClose={onClose}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(await screen.findByText("過去の受注"));

    expect(onSelect).toHaveBeenCalledWith("SO-1");
    expect(onClose).toHaveBeenCalled();
  });

  it("該当がなければその旨を表示する", async () => {
    fetchSpy.mockImplementation(async () =>
      jsonResponse({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }),
    );
    renderWithSwr(
      <DocumentCopyPickerModal
        title="📋 過去の見積から作成"
        listPath="/api/quotes"
        sortBy="quoteDate"
        documentLabel="見積"
        onClose={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("該当するデータはありません")).toBeInTheDocument(),
    );
  });
});
