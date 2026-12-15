import { describe, it, expect, vi, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { ShipmentInstructionPickerModal } from "./ShipmentInstructionPickerModal";
import { ReceiptInstructionPickerModal } from "./ReceiptInstructionPickerModal";

// BUG-165: 出庫・入庫の指示の選択画面は、使える状態(発行済み・一部実績反映)だけを一覧の API に指定すること。
// 選んだ後の確認(validate の文言)は残すため、ここでは一覧の URL だけを確かめる。

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function stubFetch(listPath: string) {
  const spy = vi.fn(async (url: string) => {
    if (String(url).startsWith(`${listPath}?`)) {
      return jsonResponse({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    }
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

function listParams(spy: ReturnType<typeof stubFetch>, listPath: string) {
  const listUrl = spy.mock.calls.map(([u]) => String(u)).find((u) => u.startsWith(`${listPath}?`)) ?? "";
  return { listUrl, params: new URL(listUrl, "http://localhost").searchParams };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("instruction picker modals (BUG-165 status filter)", () => {
  it("出荷指示の一覧は status=APPROVED,PARTIALLY_FULFILLED を付けて読む", async () => {
    const spy = stubFetch("/api/shipment-instructions");
    render(<ShipmentInstructionPickerModal onClose={vi.fn()} onSelect={vi.fn()} />, { wrapper: SwrTestWrapper });

    await vi.waitFor(() => expect(listParams(spy, "/api/shipment-instructions").listUrl).not.toBe(""));
    const { listUrl, params } = listParams(spy, "/api/shipment-instructions");
    expect(listUrl).toContain("status=APPROVED%2CPARTIALLY_FULFILLED");
    expect(params.get("status")).toBe("APPROVED,PARTIALLY_FULFILLED");
    expect(params.get("sortBy")).toBe("instructedShipDate,id");
  });

  it("入荷指示の一覧は status=APPROVED,PARTIALLY_FULFILLED を付けて読む", async () => {
    const spy = stubFetch("/api/receipt-instructions");
    render(<ReceiptInstructionPickerModal onClose={vi.fn()} onSelect={vi.fn()} />, { wrapper: SwrTestWrapper });

    await vi.waitFor(() => expect(listParams(spy, "/api/receipt-instructions").listUrl).not.toBe(""));
    const { listUrl, params } = listParams(spy, "/api/receipt-instructions");
    expect(listUrl).toContain("status=APPROVED%2CPARTIALLY_FULFILLED");
    expect(params.get("status")).toBe("APPROVED,PARTIALLY_FULFILLED");
    expect(params.get("sortBy")).toBe("instructedReceiveDate,id");
  });
});
