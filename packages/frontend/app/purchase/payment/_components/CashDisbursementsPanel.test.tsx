import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { CashDisbursementsPanel } from "./CashDisbursementsPanel";
import type { CashDisbursement } from "../_types/cash-disbursements";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

// 支払管理の「支払(単体支払)」タブの行の操作。
// 未紐づけ: 支払へ紐づけ(更新の権限)・削除(削除の権限)。紐づけ済み: 紐づけを解除(削除の権限。REQ-030 手順2)

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

function disbursement(overrides: Partial<CashDisbursement>): CashDisbursement {
  return {
    id: "CR-1",
    partnerId: "P-1",
    disbursementDate: "2026-09-10T00:00:00.000Z",
    amount: 3000,
    method: "BANK_TRANSFER",
    memo: null,
    status: "UNLINKED",
    paymentHeaderId: null,
    linkedAt: null,
    approvalStatus: "APPROVED",
    createdBy: "U-1",
    createdAt: "2026-09-10T00:00:00.000Z",
    updatedBy: "U-1",
    updatedAt: "2026-09-10T00:00:00.000Z",
    ...overrides,
  };
}

function stubFetch(rows: CashDisbursement[]) {
  const calls: Array<{ url: string; method: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? "GET" });
      // PERF-13: 取引先の名前は表示中の行の分だけ by-ids で読む(全件の一覧は読まない)
      if (String(url).startsWith("/api/partners/by-ids")) return json([{ id: "P-1", name: "取引先1", status: "active" }]);
      if (String(url).startsWith("/api/partners")) return json([]);
      if (String(url).includes("/unlink")) return json({ success: true, message: "支払の紐づけを解除しました" });
      return json(rows);
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // 取引先の名前(by-ids)の読み込みは、テストの間で持ち越さない
  resetMasterRowBatchForTests();
});

describe("CashDisbursementsPanel: 行の操作", () => {
  it("紐づけ済みの支払は、削除の権限があれば「紐づけを解除」を出し、押すと解除の API を呼ぶ", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const calls = stubFetch([disbursement({ status: "LINKED", paymentHeaderId: "BL-1" })]);
    render(<CashDisbursementsPanel canCreate canUpdate canDelete />);

    fireEvent.click(await screen.findByRole("button", { name: "紐づけを解除" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ url: "/api/purchase-cash-disbursements/CR-1/unlink", method: "POST" }),
    );
    expect(await screen.findByText("支払の紐づけを解除しました")).toBeInTheDocument();
    // 紐づけ済みの支払は、支払へ紐づけ・削除を出さない
    expect(screen.queryByRole("button", { name: "支払へ紐づけ" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "削除" })).not.toBeInTheDocument();
  });

  it("確認でキャンセルしたら、解除の API を呼ばない", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const calls = stubFetch([disbursement({ status: "LINKED", paymentHeaderId: "BL-1" })]);
    render(<CashDisbursementsPanel canCreate canUpdate canDelete />);

    fireEvent.click(await screen.findByRole("button", { name: "紐づけを解除" }));
    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(calls.some((c) => c.url.includes("/unlink"))).toBe(false);
  });

  it("削除の権限が無い時は、紐づけを解除・削除を出さない", async () => {
    stubFetch([disbursement({ id: "CR-1", status: "LINKED", paymentHeaderId: "BL-1" }), disbursement({ id: "CR-2" })]);
    render(<CashDisbursementsPanel canCreate canUpdate canDelete={false} />);

    expect(await screen.findByRole("button", { name: "支払へ紐づけ" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "紐づけを解除" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "削除" })).not.toBeInTheDocument();
  });

  it("未紐づけの支払は、更新の権限で支払へ紐づけ、削除の権限で削除を出す。承認待ちの支払はどちらも出さない", async () => {
    stubFetch([disbursement({ id: "CR-1" }), disbursement({ id: "CR-2", approvalStatus: "PENDING" })]);
    render(<CashDisbursementsPanel canCreate canUpdate canDelete />);

    expect(await screen.findAllByRole("button", { name: "支払へ紐づけ" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "削除" })).toHaveLength(1);
  });
});

// REQ-030 手順4b: 単体支払の返金(返してもらっていない残りがある未紐づけの単体支払だけ。登録の権限)
describe("CashDisbursementsPanel: 取引先の名前(PERF-13)", () => {
  it("一覧の取引先の名前は by-ids で表示中の分だけ読み、取引先の全件は読まない", async () => {
    const calls = stubFetch([disbursement({ partnerId: "P-1" })]);
    render(<CashDisbursementsPanel canCreate canUpdate canDelete />);

    expect(await screen.findByText("取引先1")).toBeInTheDocument();
    expect(calls.some((c) => c.url === "/api/partners/by-ids?ids=P-1")).toBe(true);
    expect(calls.some((c) => c.url.startsWith("/api/partners?"))).toBe(false);
  });
});

describe("CashDisbursementsPanel: 返金", () => {
  it("返してもらっていない残りがある単体支払に「返金」を出し、返金してもらった額を表示する", async () => {
    stubFetch([disbursement({ id: "CR-1", refundedAmount: 1000 }), disbursement({ id: "CR-2", refundedAmount: 3000 })]);
    render(<CashDisbursementsPanel canCreate canUpdate canDelete />);
    expect(await screen.findAllByRole("button", { name: "返金" })).toHaveLength(1);
    expect(screen.getByText("返金 ¥1,000")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返金" }));
    expect(screen.getByLabelText("返金額")).toHaveValue(2000);
  });
});
