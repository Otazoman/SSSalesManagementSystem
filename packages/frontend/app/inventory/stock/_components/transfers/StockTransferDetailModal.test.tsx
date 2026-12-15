import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StockTransferDetailModal } from "./StockTransferDetailModal";
import { SwrTestWrapper } from "../../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../../_shared/hooks/master-row-batch";
import { byIdsBody } from "../../../_test-support/master-lookup-fixtures";

// REQ-006: 倉庫間移動の詳細。何も入力していなければ、✕で確認を出さずに閉じる(ユーザーの指摘)
// PERF-15: 入庫先のロケーションは入庫先の倉庫の中から候補検索で選ぶ。出庫元の名前は明細の id だけ by-ids で読む
function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}
const ITEM = { id: "TI-1", transferId: "TF-1", itemId: "ITEM1", lotNumber: "NONE", accountCode: "ACC1", sourceLocationId: "LOC-A", quantity: 10, receivedQuantity: 0, differenceQuantity: 0, sortOrder: 0, pendingReceiptQuantity: 0 };
const DETAIL = {
  id: "TF-1", sourceWarehouseId: "WH-A", destinationWarehouseId: "WH-B", shippedDate: "2026-11-15T00:00:00.000Z", status: "IN_TRANSIT",
  shipmentId: "SH-1", shipmentInstructionId: null, receiptInstructionId: null, closedReason: null, memo: null, items: [ITEM],
  shipment: { id: "SH-1", status: "APPROVED" }, receipts: [],
};
const LOCATIONS = [
  { id: "LOC-A", warehouseId: "WH-A", name: "A-1", status: "active" },
  { id: "LOC-B", warehouseId: "WH-B", name: "B-1", status: "active" },
  { id: "LOC-C", warehouseId: "WH-B", name: "C-1", status: "active" },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetMasterRowBatchForTests();
});

function routeFetch() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST") return json({ message: "入庫しました" });
    if (url.startsWith("/api/stock-transfers/TF-1")) return json(DETAIL);
    if (url.startsWith("/api/locations/by-ids")) return json(byIdsBody(LOCATIONS, url));
    if (url.startsWith("/api/locations?")) {
      const params = new URL(url, "http://localhost").searchParams;
      const rows = LOCATIONS.filter((l) => l.warehouseId === params.get("warehouseId") && l.name.includes(params.get("keyword") ?? ""));
      return json({ data: rows, pagination: { page: 1, limit: 20, total: rows.length, totalPages: 1 } });
    }
    return json([]);
  });
}

function renderModal(onClose = vi.fn()) {
  render(
    <StockTransferDetailModal
      transferId="TF-1"
      canReceive
      warehouseName={(id) => id ?? ""}
      productName={(id) => id}
      onClose={onClose}
      onChanged={vi.fn()}
    />,
    { wrapper: SwrTestWrapper },
  );
  return onClose;
}

describe("StockTransferDetailModal", () => {
  it("何も入力していなければ、✕で確認を出さずに閉じる", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(DETAIL)));
    const confirmSpy = vi.spyOn(window, "confirm");
    const onClose = renderModal();
    await waitFor(() => expect(screen.getByLabelText("ITEM1の入庫する数量")).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("入庫先のロケーションは入庫先の倉庫の中から候補検索で選び、入庫の送信に id を入れる", async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    const confirmSpy = vi.spyOn(window, "confirm");
    const onClose = renderModal();
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByLabelText("ITEM1の入庫する数量")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("ITEM1の入庫する数量"), { target: { value: "3" } });
    await user.type(screen.getByLabelText("ITEM1の入庫するロケーション"), "B");
    await user.click(await screen.findByRole("option", { name: "B-1(LOC-B)" }));

    const search = fetchMock.mock.calls.map(([u]) => new URL(String(u), "http://localhost")).filter((u) => u.pathname === "/api/locations");
    expect(search.length).toBeGreaterThan(0);
    expect(search.every((u) => u.searchParams.get("warehouseId") === "WH-B")).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "入庫する" }));
    });
    await waitFor(() => expect(screen.getByLabelText("ITEM1の入庫する数量")).toHaveValue(null));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toMatchObject({
      items: [{ transferItemId: "TI-1", locationId: "LOC-B", quantity: 3 }],
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("出庫元のロケーションは名前で出す(明細の id だけ by-ids で読む)", async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    renderModal();
    expect(await screen.findByText("A-1")).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/locations/by-ids"))).toEqual([
      "/api/locations/by-ids?ids=LOC-A",
    ]);
  });
});
