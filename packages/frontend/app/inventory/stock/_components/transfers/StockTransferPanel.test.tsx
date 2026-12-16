import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StockTransferPanel } from "./StockTransferPanel";
import { SwrTestWrapper } from "../../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../../_shared/hooks/master-row-batch";
import { byIdsBody } from "../../../_test-support/master-lookup-fixtures";

// REQ-006: 倉庫間移動の一覧・入庫
function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

const ITEM = { id: "TI-1", transferId: "TF-1", itemId: "ITEM1", lotNumber: "NONE", accountCode: "ACC1", sourceLocationId: "LOC-A", quantity: 10, receivedQuantity: 4, differenceQuantity: 0, sortOrder: 0 };
const TRANSFER = {
  id: "TF-1", sourceWarehouseId: "WH-A", destinationWarehouseId: "WH-B", shippedDate: "2026-11-15T00:00:00.000Z", status: "PARTIALLY_RECEIVED",
  shipmentId: "SH-1", shipmentInstructionId: null, receiptInstructionId: null, closedReason: null, memo: null, items: [ITEM],
};

// PERF-15: ロケーションは全件を読まず、入庫先の倉庫の中から候補検索(keyword・warehouseId)で選ぶ
const LOCATIONS = [
  { id: "LOC-A", warehouseId: "WH-A", name: "A-1", status: "active" },
  { id: "LOC-B", warehouseId: "WH-B", name: "B-1", status: "active" },
];

function stubFetch(posted: Array<{ url: string; body: unknown }> = [], searched: URL[] = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") {
        posted.push({ url, body: JSON.parse(String(init.body)) });
        return json({ message: "入庫しました" });
      }
      if (url.includes("/api/warehouses")) return json([{ id: "WH-A", name: "本社倉庫", warehouseType: "INTERNAL", status: "active" }, { id: "WH-B", name: "第二倉庫", warehouseType: "INTERNAL", status: "active" }]);
      if (url.includes("/api/locations/by-ids")) return json(byIdsBody(LOCATIONS, url));
      if (url.includes("/api/locations?")) {
        const params = new URL(url, "http://localhost").searchParams;
        searched.push(new URL(url, "http://localhost"));
        const rows = LOCATIONS.filter((l) => l.warehouseId === params.get("warehouseId") && l.name.includes(params.get("keyword") ?? ""));
        return json({ data: rows, pagination: { page: 1, limit: 20, total: rows.length, totalPages: 1 } });
      }
      if (url.includes("/api/products")) return json([{ id: "ITEM1", name: "移動する品目" }]);
      if (url.includes("/api/stock-transfers/TF-1")) return json({ ...TRANSFER, items: [{ ...ITEM, pendingReceiptQuantity: 0 }], shipment: { id: "SH-1", status: "APPROVED" }, receipts: [] });
      if (url.includes("/api/stock-transfers")) return json([TRANSFER]);
      return json([]);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetMasterRowBatchForTests();
});

describe("StockTransferPanel(REQ-006)", () => {
  it("一覧に移動元 → 移動先・品目・輸送中の数量・状態を出す", async () => {
    stubFetch();
    render(<StockTransferPanel mode="ship" canCreate />);
    await waitFor(() => expect(screen.getByText("本社倉庫 → 第二倉庫")).toBeInTheDocument());
    expect(screen.getByText("移動する品目")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
    expect(screen.getAllByText("一部入庫").some((el) => el.tagName !== "OPTION")).toBe(true);
    expect(screen.getByRole("button", { name: /倉庫間移動を作る/ })).toBeInTheDocument();
  });

  it("入荷の画面では、輸送中の残りを数量とロケーションを選んで入庫する", async () => {
    const posted: Array<{ url: string; body: unknown }> = [];
    const searched: URL[] = [];
    stubFetch(posted, searched);
    const user = userEvent.setup();
    // TSK-020: 入庫・完了は入荷の更新の権限で出す
    render(<StockTransferPanel mode="receive" canCreate canUpdate />, { wrapper: SwrTestWrapper });
    await waitFor(() => expect(screen.getByRole("button", { name: "入庫する" })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /倉庫間移動を作る/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "入庫する" }));
    await waitFor(() => expect(screen.getByLabelText("移動する品目の入庫する数量")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("移動する品目の入庫する数量"), { target: { value: "6" } });
    await user.type(screen.getByLabelText("移動する品目の入庫するロケーション"), "B");
    await user.click(await screen.findByRole("option", { name: "B-1(LOC-B)" }));
    expect(searched.length).toBeGreaterThan(0);
    expect(searched.every((u) => u.searchParams.get("warehouseId") === "WH-B")).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "入庫する" }).at(-1)!);
    });
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].url).toContain("/api/stock-transfers/TF-1/receive");
    expect(posted[0].body).toMatchObject({ items: [{ transferItemId: "TI-1", locationId: "LOC-B", quantity: 6 }] });
  });

  it("TSK-020: 入荷の更新の権限が無い時は、入庫するを出さず詳細だけ見られる", async () => {
    stubFetch([]);
    render(<StockTransferPanel mode="receive" canCreate canUpdate={false} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "詳細" })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "入庫する" })).not.toBeInTheDocument();
  });
});
