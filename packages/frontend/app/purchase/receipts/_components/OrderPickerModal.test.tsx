import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { OrderPickerModal } from "./OrderPickerModal";

import type { ReactElement } from "react";
const renderWithSwr = (ui: ReactElement) => render(ui, { wrapper: SwrTestWrapper });

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function pagedResponse(items: unknown[]) {
  return jsonResponse({ data: items, pagination: { page: 1, limit: 20, total: items.length, totalPages: items.length ? 1 : 0 } });
}

const orders = [
  { id: "PO-0001", title: "製品X 納入", partnerId: "P-1", status: "APPROVED", totalAmount: 1000 },
  { id: "PO-0002", title: "製品Y 納入", partnerId: "P-2", status: "APPROVED", totalAmount: 2000 },
];

// 一覧APIは keyword(番号・件名のどちらかに一致)で絞る(BUG-162: 一覧の検索は番号または件名)
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = new URL(url.toString(), "http://localhost");
      if (!u.pathname.startsWith("/api/purchase-orders")) return jsonResponse([]);
      // 一覧 API は keyword(番号または件名)で絞り、{data, pagination} で返す
      const keyword = u.searchParams.get("keyword");
      return pagedResponse(orders.filter((o) => !keyword || o.id.includes(keyword) || (o.title ?? "").includes(keyword)));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OrderPickerModal: BUG-064 発注の検索", () => {
  it("発注番号で検索すると見つかる", async () => {
    renderWithSwr(<OrderPickerModal onClose={vi.fn()} onApply={vi.fn()} />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "PO-0002" } });

    await waitFor(() => expect(screen.queryByText("PO-0001")).not.toBeInTheDocument());
    expect(screen.getByText("PO-0002")).toBeInTheDocument();
  });

  it("件名で検索すると見つかる", async () => {
    renderWithSwr(<OrderPickerModal onClose={vi.fn()} onApply={vi.fn()} />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "製品X" } });

    // 検索の結果(読み込み後)が出るまで待つ(読み込み中の間は一覧を出さない)
    await waitFor(() => {
      expect(screen.queryByText("読み込み中...")).not.toBeInTheDocument();
      expect(screen.queryByText("PO-0002")).not.toBeInTheDocument();
    });
    expect(screen.getByText("PO-0001")).toBeInTheDocument();
  });

  it("前回選んだ発注番号を初期値にして開いた時も、その発注が一覧に表示される(空にならない)", async () => {
    renderWithSwr(<OrderPickerModal initialOrderId="PO-0001" onClose={vi.fn()} onApply={vi.fn()} />);

    expect(await screen.findByText("PO-0001")).toBeInTheDocument();
  });
});

describe("OrderPickerModal: BUG-117 発注の件名を引き継ぐ", () => {
  it("取り込む時に、選んだ発注の件名を渡す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url.toString(), "http://localhost");
        if (u.pathname.startsWith("/api/purchase-recognitions/order-progress/")) {
          return jsonResponse([
            { sourceOrderItemId: "POI-1", itemId: "ITEM-1", itemName: "品目", orderedQuantity: 2, recognizedQuantity: 0, remainingQuantity: 2, unitPrice: 100, unitCode: "PCS", taxCategoryCode: "T10", accountCode: null },
          ]);
        }
        if (u.pathname.startsWith("/api/purchase-orders")) return pagedResponse(orders);
        return jsonResponse([]);
      }),
    );
    const onApply = vi.fn();
    renderWithSwr(<OrderPickerModal onClose={vi.fn()} onApply={onApply} />);
    fireEvent.click(await screen.findByText("PO-0001"));
    const confirm = await screen.findByRole("button", { name: /取り込む|反映|明細を追加|決定/ });
    fireEvent.click(confirm);
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][4]).toBe("製品X 納入");
  });
});
