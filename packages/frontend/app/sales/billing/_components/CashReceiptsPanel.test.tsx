import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CashReceiptsPanel } from "./CashReceiptsPanel";
import type { CashReceipt } from "../_types/cash-receipts";

// 請求管理の「入金(単体入金)」タブの行の操作。
// 未紐づけ: 請求へ紐づけ(更新の権限)・削除(削除の権限)。紐づけ済み: 紐づけを解除(削除の権限。REQ-030 手順2)

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

function receipt(overrides: Partial<CashReceipt>): CashReceipt {
  return {
    id: "CR-1",
    partnerId: "P-1",
    receiptDate: "2026-09-10T00:00:00.000Z",
    amount: 3000,
    method: "BANK_TRANSFER",
    memo: null,
    status: "UNLINKED",
    billingHeaderId: null,
    linkedAt: null,
    approvalStatus: "APPROVED",
    ...overrides,
  };
}

function stubFetch(rows: CashReceipt[]) {
  const calls: Array<{ url: string; method: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? "GET" });
      if (String(url).startsWith("/api/partners")) return json([{ id: "P-1", name: "取引先1", status: "active" }]);
      if (String(url).includes("/unlink")) return json({ success: true, message: "入金の紐づけを解除しました" });
      return json(rows);
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CashReceiptsPanel: 行の操作", () => {
  it("紐づけ済みの入金は、削除の権限があれば「紐づけを解除」を出し、押すと解除の API を呼ぶ", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const calls = stubFetch([receipt({ status: "LINKED", billingHeaderId: "BL-1" })]);
    render(<CashReceiptsPanel canCreate canUpdate canDelete />);

    fireEvent.click(await screen.findByRole("button", { name: "紐づけを解除" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ url: "/api/sales-cash-receipts/CR-1/unlink", method: "POST" }),
    );
    expect(await screen.findByText("入金の紐づけを解除しました")).toBeInTheDocument();
    // 紐づけ済みの入金は、請求へ紐づけ・削除を出さない
    expect(screen.queryByRole("button", { name: "請求へ紐づけ" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "削除" })).not.toBeInTheDocument();
  });

  it("確認でキャンセルしたら、解除の API を呼ばない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const calls = stubFetch([receipt({ status: "LINKED", billingHeaderId: "BL-1" })]);
    render(<CashReceiptsPanel canCreate canUpdate canDelete />);

    fireEvent.click(await screen.findByRole("button", { name: "紐づけを解除" }));
    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(calls.some((c) => c.url.includes("/unlink"))).toBe(false);
  });

  it("削除の権限が無い時は、紐づけを解除・削除を出さない", async () => {
    stubFetch([receipt({ id: "CR-1", status: "LINKED", billingHeaderId: "BL-1" }), receipt({ id: "CR-2" })]);
    render(<CashReceiptsPanel canCreate canUpdate canDelete={false} />);

    expect(await screen.findByRole("button", { name: "請求へ紐づけ" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "紐づけを解除" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "削除" })).not.toBeInTheDocument();
  });

  it("未紐づけの入金は、更新の権限で請求へ紐づけ、削除の権限で削除を出す。承認待ちの入金はどちらも出さない", async () => {
    stubFetch([receipt({ id: "CR-1" }), receipt({ id: "CR-2", approvalStatus: "PENDING" })]);
    render(<CashReceiptsPanel canCreate canUpdate canDelete />);

    expect(await screen.findAllByRole("button", { name: "請求へ紐づけ" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "削除" })).toHaveLength(1);
  });
});
