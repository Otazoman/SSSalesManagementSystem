import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseBacklogTab } from "./PurchaseBacklogTab";

const ROW = {
  purchaseOrderId: "PO-1",
  orderDate: "2026-11-09T15:00:00.000Z",
  partnerId: "S-1",
  partnerName: "仕入先X",
  orderItemId: "POI-1",
  itemId: "ITEM-A",
  itemName: "品目A",
  quantity: 10,
  receivedQuantity: 4,
  remainingQuantity: 6,
  deliveryDate: "2000-01-01",
  overdue: true,
};

const NOT_OVERDUE_ROW = {
  ...ROW,
  orderItemId: "POI-2",
  purchaseOrderId: "PO-2",
  deliveryDate: "2999-12-31",
  overdue: false,
};

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

let fetchSpy: ReturnType<typeof vi.fn>;

function mockFetch(rows: unknown[] = [ROW, NOT_OVERDUE_ROW]) {
  fetchSpy = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.startsWith("/api/analytics/inventory/purchase-backlog")) return jsonResponse(rows);
    // 仕入先・品目は候補検索で選ぶ(入力した文字で候補を読む)
    if (u.startsWith("/api/partners?")) return jsonResponse([{ id: "S-1", name: "仕入先X", status: "active" }]);
    if (u.startsWith("/api/products?")) return jsonResponse([{ id: "ITEM-A", name: "品目A", status: "active" }]);
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", fetchSpy);
}

const calledUrls = () => fetchSpy.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const renderTab = () => render(<PurchaseBacklogTab />, { wrapper: SwrTestWrapper });

/** 仕入先と品目を、入力して候補から選ぶ */
async function pickSupplierAndItem(container: HTMLElement) {
  await userEvent.type(container.querySelector("#purchase-backlog-partner") as HTMLElement, "S");
  await userEvent.click(await screen.findByRole("option", { name: /仕入先X/ }));
  await userEvent.type(container.querySelector("#purchase-backlog-item") as HTMLElement, "ITEM");
  await userEvent.click(await screen.findByRole("option", { name: /品目A/ }));
}

describe("発注残のタブ", () => {
  it("既定の条件で集計すると発注残の API を呼び、入荷済みと残数を表示する", async () => {
    mockFetch();
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("PO-1")).toBeInTheDocument());
    expect(screen.getAllByRole("cell", { name: "仕入先X" })).toHaveLength(2);
    expect(calledUrls()).toContain("/api/analytics/inventory/purchase-backlog");
    expect(screen.getByText("PO-1")).toBeInTheDocument();
    expect(screen.getByText("2000-01-01")).toBeInTheDocument();
  });

  it("納期を過ぎた明細だけに「納期超過」の印を付ける", async () => {
    mockFetch();
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("PO-2")).toBeInTheDocument());
    // 列の見出し「納期超過」は除き、印(バッジ)だけを数える
    const badges = screen.getAllByText("納期超過").filter((el) => el.tagName === "SPAN");
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveClass("bg-red-50", "text-red-800");
    expect(badges[0].closest("tr")).toHaveTextContent("PO-1");
  });

  it("仕入先・品目・発注日の期間と、納期超過のみをクエリにして送る", async () => {
    mockFetch([ROW]);
    const { container } = renderTab();
    await pickSupplierAndItem(container);
    fireEvent.change(container.querySelector("#purchase-backlog-from") as HTMLInputElement, { target: { value: "2026-11-01" } });
    fireEvent.change(container.querySelector("#purchase-backlog-to") as HTMLInputElement, { target: { value: "2026-11-30" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "納期超過のみ" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));

    await waitFor(() => expect(screen.getByText("PO-1")).toBeInTheDocument());
    const url = calledUrls().find((u) => u.startsWith("/api/analytics/inventory/purchase-backlog")) ?? "";
    const params = new URL(url, "http://localhost").searchParams;
    expect(params.get("partnerId")).toBe("S-1");
    expect(params.get("itemId")).toBe("ITEM-A");
    expect(params.get("orderDateFrom")).toBe("2026-11-01");
    expect(params.get("orderDateTo")).toBe("2026-11-30");
    expect(params.get("overdueOnly")).toBe("true");
  });

  it("条件をクリアすると、条件と結果が既定に戻る(CSV は押せなくなる)", async () => {
    mockFetch([ROW]);
    const { container } = renderTab();
    await userEvent.type(container.querySelector("#purchase-backlog-partner") as HTMLElement, "S");
    await userEvent.click(await screen.findByRole("option", { name: /仕入先X/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "納期超過のみ" }));
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("PO-1")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect(screen.queryByText("PO-1")).not.toBeInTheDocument();
    expect((container.querySelector("#purchase-backlog-partner") as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("checkbox", { name: "納期超過のみ" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole("button", { name: "CSVをダウンロード" })).toBeDisabled();
  });

  it("該当が 0 件なら CSV は押せない", async () => {
    mockFetch([]);
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "集計する" }));
    await waitFor(() => expect(screen.getByText("該当する発注残はありません。")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "CSVをダウンロード" })).toBeDisabled();
  });
});
