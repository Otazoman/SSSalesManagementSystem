import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { ManualLocationPicker } from "./ManualLocationPicker";
import { WarehouseRecord } from "../_types";

const warehouses: WarehouseRecord[] = [
  { id: "WH-001", name: "東京倉庫", warehouseType: "INTERNAL", status: "active" },
  { id: "WH-002", name: "大阪倉庫", warehouseType: "INTERNAL", status: "active" },
];

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function locationRow(id: string, name: string, warehouseId: string): Record<string, unknown> {
  return {
    id, warehouseId, name, memo: null, status: "active",
    createdBy: "E001", createdAt: "2026-01-01T00:00:00.000Z", updatedBy: "E001", updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function mockFetch(handler: (url: URL) => unknown) {
  const spy = vi.fn(async (input: RequestInfo | URL) => jsonResponse(handler(new URL(String(input), "http://localhost"))));
  vi.stubGlobal("fetch", spy);
  return spy;
}

function locationListUrls(spy: { mock: { calls: unknown[][] } }): URL[] {
  return spy.mock.calls.map((c) => new URL(String(c[0]), "http://localhost")).filter((u) => u.pathname === "/api/locations");
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

// PERF-15: ロケーションは全件を読まず、倉庫を選んでから、その倉庫の中だけを候補検索で選ぶ
describe("ManualLocationPicker(倉庫を選んでから、ロケーションを候補検索で選ぶ)", () => {
  it("倉庫を選ぶまでは、ロケーションの欄は無効で、候補もロケーションの一覧も読まない", async () => {
    const fetchSpy = mockFetch(() => []);
    const user = userEvent.setup();
    render(<ManualLocationPicker warehouses={warehouses} onSelect={vi.fn()} />, { wrapper: SwrTestWrapper });

    const input = screen.getByLabelText("ロケーション");
    expect(input).toBeDisabled();
    await user.click(input);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(locationListUrls(fetchSpy)).toHaveLength(0);
  });

  it("倉庫を選ぶと、その倉庫の有効なロケーションを keyword で候補検索する(warehouseId を付ける)", async () => {
    const fetchSpy = mockFetch((url) =>
      url.pathname === "/api/locations"
        ? { data: [locationRow("A-01", "棚A", "WH-001")], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }
        : [],
    );
    const user = userEvent.setup();
    render(<ManualLocationPicker warehouses={warehouses} onSelect={vi.fn()} />, { wrapper: SwrTestWrapper });

    await user.selectOptions(document.querySelector("select")!, "WH-001");
    await user.type(screen.getByLabelText("ロケーション"), "A");

    expect(await screen.findByRole("option", { name: "棚A(A-01)" })).toBeInTheDocument();
    const typed = locationListUrls(fetchSpy).filter((u) => u.searchParams.get("keyword") === "A");
    expect(typed.length).toBeGreaterThan(0);
    expect(typed.every((u) => u.searchParams.get("warehouseId") === "WH-001")).toBe(true);
  });

  it("候補を選ぶと onSelect へ、そのロケーションを渡す", async () => {
    mockFetch((url) =>
      url.pathname === "/api/locations"
        ? { data: [locationRow("A-01", "棚A", "WH-001")], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }
        : [],
    );
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<ManualLocationPicker warehouses={warehouses} onSelect={onSelect} />, { wrapper: SwrTestWrapper });

    await user.selectOptions(document.querySelector("select")!, "WH-001");
    await user.type(screen.getByLabelText("ロケーション"), "A");
    await user.click(await screen.findByRole("option", { name: "棚A(A-01)" }));

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "A-01", warehouseId: "WH-001" }));
  });

  it("倉庫を変えると、選んでいたロケーションの欄は空に戻る", async () => {
    mockFetch((url) =>
      url.pathname === "/api/locations"
        ? { data: [locationRow("A-01", "棚A", "WH-001")], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }
        : url.pathname === "/api/locations/by-ids"
          ? [locationRow("A-01", "棚A", "WH-001")]
          : [],
    );
    const user = userEvent.setup();
    render(<ManualLocationPicker warehouses={warehouses} onSelect={vi.fn()} />, { wrapper: SwrTestWrapper });

    const warehouseSelect = document.querySelector("select")!;
    await user.selectOptions(warehouseSelect, "WH-001");
    await user.type(screen.getByLabelText("ロケーション"), "A");
    await user.click(await screen.findByRole("option", { name: "棚A(A-01)" }));
    expect(await screen.findByDisplayValue("棚A(A-01)")).toBeInTheDocument();

    await user.selectOptions(warehouseSelect, "WH-002");
    expect(screen.getByLabelText("ロケーション")).toHaveValue("");
  });
});
