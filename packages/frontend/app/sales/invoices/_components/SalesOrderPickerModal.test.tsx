import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SalesOrderPickerModal } from "./SalesOrderPickerModal";

import type { ReactElement } from "react";
const renderWithSwr = (ui: ReactElement) => render(ui, { wrapper: SwrTestWrapper });

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function pagedResponse(items: unknown[]) {
  return jsonResponse({ data: items, pagination: { page: 1, limit: 20, total: items.length, totalPages: items.length ? 1 : 0 } });
}

const orders = [
  { id: "SO-0001", title: "製品X 納入", partnerId: "P-1", status: "APPROVED", totalAmount: 1000 },
  { id: "SO-0002", title: "製品Y 納入", partnerId: "P-2", status: "APPROVED", totalAmount: 2000 },
];

// 一覧APIは keyword(番号・件名のどちらかに一致)で絞る(BUG-162: 一覧の検索は番号または件名)
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = new URL(url.toString(), "http://localhost");
      if (!u.pathname.startsWith("/api/sales-orders")) return jsonResponse([]);
      // 一覧 API は keyword(番号または件名)で絞り、{data, pagination} で返す
      const keyword = u.searchParams.get("keyword");
      return pagedResponse(orders.filter((o) => !keyword || o.id.includes(keyword) || (o.title ?? "").includes(keyword)));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SalesOrderPickerModal: BUG-064 受注の検索", () => {
  it("受注番号で検索すると見つかる", async () => {
    renderWithSwr(<SalesOrderPickerModal onClose={vi.fn()} onApply={vi.fn()} />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "SO-0002" } });

    await waitFor(() => expect(screen.queryByText("SO-0001")).not.toBeInTheDocument());
    expect(screen.getByText("SO-0002")).toBeInTheDocument();
  });

  it("件名で検索すると見つかる", async () => {
    renderWithSwr(<SalesOrderPickerModal onClose={vi.fn()} onApply={vi.fn()} />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "製品X" } });

    // 検索の結果(読み込み後)が出るまで待つ(読み込み中の間は一覧を出さない)
    await waitFor(() => {
      expect(screen.queryByText("読み込み中...")).not.toBeInTheDocument();
      expect(screen.queryByText("SO-0002")).not.toBeInTheDocument();
    });
    expect(screen.getByText("SO-0001")).toBeInTheDocument();
  });

  it("前回選んだ受注番号を初期値にして開いた時も、その受注が一覧に表示される(空にならない)", async () => {
    renderWithSwr(<SalesOrderPickerModal initialSalesOrderId="SO-0001" onClose={vi.fn()} onApply={vi.fn()} />);

    expect(await screen.findByText("SO-0001")).toBeInTheDocument();
  });
});
