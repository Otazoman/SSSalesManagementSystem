import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { ReceiptInstructionPickerModal } from "./ReceiptInstructionPickerModal";

// BUG-162: 入庫の「消込対象の入荷指示」を一覧から選ぶモーダルのテスト
// 行には元の発注番号・状態・日付を出し、消込に使えない状態の指示は選ばせない。

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

const INSTRUCTIONS = [
  { id: "RI-1", partnerId: "P-1", status: "APPROVED", warehouseId: "WH-1", orderId: "PO-1", instructedReceiveDate: "2026-10-05" },
  { id: "RI-2", partnerId: "P-1", status: "DRAFT", warehouseId: "WH-1", orderId: null, instructedReceiveDate: null },
];

function stubFetch() {
  const spy = vi.fn(async (url: string) => {
    if (String(url).startsWith("/api/receipt-instructions?")) {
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

describe("ReceiptInstructionPickerModal", () => {
  it("番号で探せる一覧を、日付の新しい順・20件ずつで読み、元の受注番号と状態を出す", async () => {
    const spy = stubFetch();
    render(<ReceiptInstructionPickerModal onClose={vi.fn()} onSelect={vi.fn()} />, { wrapper: SwrTestWrapper });

    const row = await screen.findByRole("button", { name: /RI-1/ });
    expect(row).toHaveTextContent("発注 PO-1");
    expect(row).toHaveTextContent("2026-10-05");

    const listUrl = spy.mock.calls.map(([u]) => String(u)).find((u) => u.startsWith("/api/receipt-instructions?")) ?? "";
    const params = new URL(listUrl, "http://localhost").searchParams;
    expect(params.get("page")).toBe("1");
    expect(params.get("limit")).toBe("20");
    expect(params.get("sortBy")).toBe("instructedReceiveDate,id");
    expect(params.get("sortOrder")).toBe("desc,desc");
  });

  it("消込に使える指示を選ぶと、その番号で onSelect を呼ぶ", async () => {
    stubFetch();
    const onSelect = vi.fn();
    render(<ReceiptInstructionPickerModal onClose={vi.fn()} onSelect={onSelect} />, { wrapper: SwrTestWrapper });

    fireEvent.click(await screen.findByRole("button", { name: /RI-1/ }));
    expect(onSelect).toHaveBeenCalledWith("RI-1");
  });

  it("消込に使えない状態の指示は選ばせず、理由を出す", async () => {
    stubFetch();
    const onSelect = vi.fn();
    render(<ReceiptInstructionPickerModal onClose={vi.fn()} onSelect={onSelect} />, { wrapper: SwrTestWrapper });

    fireEvent.click(await screen.findByRole("button", { name: /RI-2/ }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("消込に使えません");
  });
});
