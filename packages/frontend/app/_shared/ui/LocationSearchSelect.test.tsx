import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import { LocationSearchSelect, locationLabel, locationSearchUrl, LOCATION_SEARCH_NO_WAREHOUSE_PLACEHOLDER } from "./LocationSearchSelect";
import type { LocationListRow } from "../types/master-rows";
import { resetMasterRowBatchForTests } from "../hooks/master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function location(id: string, name: string, warehouseId = "W1"): LocationListRow {
  return {
    id, warehouseId, name, memo: null, status: "active",
    createdBy: "E001", createdAt: "2026-01-01T00:00:00.000Z", updatedBy: "E001", updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

/** 親の画面に見立てた欄(選んだ値を value に戻す) */
function LocationHost({ warehouseId, initial = "", status, onChangeSpy }: { warehouseId: string; initial?: string; status?: "active" | "all"; onChangeSpy?: (row: LocationListRow | null) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="loc-select">ロケーション</label>
      <LocationSearchSelect
        id="loc-select"
        warehouseId={warehouseId}
        status={status}
        value={value}
        onChange={(row) => {
          onChangeSpy?.(row);
          setValue(row?.id ?? "");
        }}
      />
      <output data-testid="current-value">{value}</output>
    </>
  );
}

function mockFetch(handler: (url: URL) => unknown) {
  const spy = vi.fn(async (input: RequestInfo | URL) => jsonResponse(handler(new URL(String(input), "http://localhost"))));
  vi.stubGlobal("fetch", spy);
  return spy;
}

function locationListUrls(spy: { mock: { calls: unknown[][] } }): URL[] {
  return spy.mock.calls.map((c) => new URL(String(c[0]), "http://localhost")).filter((u) => u.pathname === "/api/locations");
}

describe("locationSearchUrl(候補の一覧の URL)", () => {
  it("keyword・warehouseId・status・page・limit=20・id 昇順を付ける", () => {
    const url = new URL(locationSearchUrl("W1", "A-0", "all", 3), "http://localhost");
    expect(url.pathname).toBe("/api/locations");
    expect(url.searchParams.get("keyword")).toBe("A-0");
    expect(url.searchParams.get("warehouseId")).toBe("W1");
    expect(url.searchParams.get("status")).toBe("all");
    expect(url.searchParams.get("page")).toBe("3");
    expect(url.searchParams.get("limit")).toBe("20");
    expect(url.searchParams.get("sortBy")).toBe("id");
    expect(url.searchParams.get("sortOrder")).toBe("asc");
  });

  it("状態の既定は active、page の既定は 1", () => {
    const url = new URL(locationSearchUrl("W1", ""), "http://localhost");
    expect(url.searchParams.get("status")).toBe("active");
    expect(url.searchParams.get("page")).toBe("1");
  });
});

describe("locationLabel", () => {
  it("表示名は「名前(コード)」(MoveToStockSection の「名前(id)」と同じ形)", () => {
    expect(locationLabel(location("A-01", "棚A"))).toBe("棚A(A-01)");
  });
});

describe("LocationSearchSelect(ロケーションの候補検索)", () => {
  it("倉庫が空の時は無効で、倉庫を選ぶ文言を出し、候補も名前も読まない", async () => {
    const fetchSpy = mockFetch(() => []);
    const user = userEvent.setup();
    render(<LocationHost warehouseId="" />, { wrapper: SwrTestWrapper });

    const input = screen.getByLabelText("ロケーション");
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute("placeholder", LOCATION_SEARCH_NO_WAREHOUSE_PLACEHOLDER);
    await user.click(input);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("倉庫を選ぶと、その倉庫の有効なロケーションを keyword で読む(warehouseId・status=active・limit=20)", async () => {
    const fetchSpy = mockFetch((url) => (url.pathname === "/api/locations" ? { data: [location("A-01", "棚A")], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } } : []));
    const user = userEvent.setup();
    render(<LocationHost warehouseId="W1" />, { wrapper: SwrTestWrapper });

    await user.type(screen.getByLabelText("ロケーション"), "A-0");

    expect(await screen.findByRole("option", { name: "棚A(A-01)" })).toBeInTheDocument();
    const typed = locationListUrls(fetchSpy).filter((u) => u.searchParams.get("keyword") === "A-0");
    expect(typed).toHaveLength(1);
    expect(typed[0].searchParams.get("warehouseId")).toBe("W1");
    expect(typed[0].searchParams.get("status")).toBe("active");
    expect(typed[0].searchParams.get("limit")).toBe("20");
  });

  it("status=\"all\" を渡すと、候補の状態に all を送る", async () => {
    const fetchSpy = mockFetch(() => ({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }));
    const user = userEvent.setup();
    render(<LocationHost warehouseId="W1" status="all" />, { wrapper: SwrTestWrapper });

    await user.type(screen.getByLabelText("ロケーション"), "X");
    await screen.findByText("該当なし");
    expect(locationListUrls(fetchSpy).some((u) => u.searchParams.get("status") === "all")).toBe(true);
  });

  it("候補を選ぶと、値はロケーションの id で、表示は「名前(コード)」になる", async () => {
    mockFetch((url) => (url.pathname === "/api/locations" ? { data: [location("A-01", "棚A")], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } } : []));
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<LocationHost warehouseId="W1" onChangeSpy={onChange} />, { wrapper: SwrTestWrapper });

    await user.type(screen.getByLabelText("ロケーション"), "A");
    await user.click(await screen.findByRole("option", { name: "棚A(A-01)" }));

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: "A-01" }));
    expect(screen.getByTestId("current-value")).toHaveTextContent("A-01");
    expect(screen.getByLabelText("ロケーション")).toHaveValue("棚A(A-01)");
  });

  it("選択中の値は by-ids で id を読んで、「名前(コード)」を出す", async () => {
    const fetchSpy = mockFetch((url) => (url.pathname === "/api/locations/by-ids" ? [location("A-01", "棚A")] : []));
    render(<LocationHost warehouseId="W1" initial="A-01" />, { wrapper: SwrTestWrapper });

    expect(await screen.findByDisplayValue("棚A(A-01)")).toBeInTheDocument();
    const byIds = fetchSpy.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/locations/by-ids"));
    expect(byIds).toEqual(["/api/locations/by-ids?ids=A-01"]);
  });
});
