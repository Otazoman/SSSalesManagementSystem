import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { ShipmentInstructionPickerModal } from "./ShipmentInstructionPickerModal";

// BUG-162: 出庫の「消込対象の出荷指示」を一覧から選ぶモーダルのテスト
// 行には元の受注番号・状態・日付を出し、消込に使えない状態の指示は選ばせない。

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

const INSTRUCTIONS = [
  { id: "SI-1", partnerId: "P-1", status: "APPROVED", warehouseId: "WH-1", salesOrderId: "SO-1", instructedShipDate: "2026-10-05" },
  { id: "SI-2", partnerId: "P-1", status: "DRAFT", warehouseId: "WH-1", salesOrderId: null, instructedShipDate: null },
];

function stubFetch() {
  const spy = vi.fn(async (url: string) => {
    if (String(url).startsWith("/api/shipment-instructions?")) {
      return jsonResponse({ data: INSTRUCTIONS, pagination: { page: 1, limit: 20, total: 2, totalPages: 1 } });
    }
    return jsonResponse([{ id: "P-1", name: "得意先A" }]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ShipmentInstructionPickerModal", () => {
  it("番号で探せる一覧を、日付の新しい順・20件ずつで読み、元の受注番号と状態を出す", async () => {
    const spy = stubFetch();
    render(<ShipmentInstructionPickerModal onClose={vi.fn()} onSelect={vi.fn()} />, { wrapper: SwrTestWrapper });

    const row = await screen.findByRole("button", { name: /SI-1/ });
    expect(row).toHaveTextContent("受注 SO-1");
    expect(row).toHaveTextContent("2026-10-05");

    const listUrl = spy.mock.calls.map(([u]) => String(u)).find((u) => u.startsWith("/api/shipment-instructions?")) ?? "";
    const params = new URL(listUrl, "http://localhost").searchParams;
    expect(params.get("page")).toBe("1");
    expect(params.get("limit")).toBe("20");
    expect(params.get("sortBy")).toBe("instructedShipDate,id");
    expect(params.get("sortOrder")).toBe("desc,desc");
  });

  it("消込に使える指示を選ぶと、その番号で onSelect を呼ぶ", async () => {
    stubFetch();
    const onSelect = vi.fn();
    render(<ShipmentInstructionPickerModal onClose={vi.fn()} onSelect={onSelect} />, { wrapper: SwrTestWrapper });

    fireEvent.click(await screen.findByRole("button", { name: /SI-1/ }));
    expect(onSelect).toHaveBeenCalledWith("SI-1");
  });

  it("消込に使えない状態の指示は選ばせず、理由を出す", async () => {
    stubFetch();
    const onSelect = vi.fn();
    render(<ShipmentInstructionPickerModal onClose={vi.fn()} onSelect={onSelect} />, { wrapper: SwrTestWrapper });

    fireEvent.click(await screen.findByRole("button", { name: /SI-2/ }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("消込に使えません");
  });
});
