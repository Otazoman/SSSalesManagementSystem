import { describe, it, expect, vi, afterEach } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { BillingTable } from "./BillingTable";
import type { BillingRecord } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

// TSK-019: BillingTable のテスト(取引先名・前受請求の印・選択と送信の出し分け・行クリックと並び替え)

function billing(overrides: Partial<BillingRecord>): BillingRecord {
  return {
    id: "BL-1",
    partnerId: "P-1",
    billingDate: "2026-09-30T00:00:00.000Z",
    totalAmount: 5500,
    mode: "PER_TRANSACTION",
    status: "UNPAID",
    reconciliationStatus: "UNRECONCILED",
    billingType: "NORMAL",
    ...overrides,
  } as BillingRecord;
}

// 取引先名は by-ids(PERF-13)で読む
const partners = [{ id: "P-1", name: "取引先1" }];

function renderTable(overrides: Partial<ComponentProps<typeof BillingTable>> & { partnerRows?: typeof partners } = {}) {
  const { partnerRows = partners, ...rest } = overrides;
  const props = {
    billings: [billing({})],
    onOpenDetail: vi.fn(),
    ...rest,
  };
  stubMasterByIds({ partners: partnerRows });
  render(<BillingTable {...props} />, { wrapper: SwrTestWrapper });
  return props;
}

describe("BillingTable: 表示", () => {
  it("取引先の名前・請求日・税込の合計を出す", async () => {
    renderTable();
    expect(await screen.findByText("取引先1")).toBeInTheDocument();
    expect(screen.getByText("2026-09-30")).toBeInTheDocument();
    expect(screen.getByText("¥5,500")).toBeInTheDocument();
    expect(screen.getByText("該当 1 件")).toBeInTheDocument();
  });

  it("取引先が見つからない時は、取引先のコードをそのまま出す", async () => {
    renderTable({ partnerRows: [] });
    expect(await screen.findByText("P-1")).toBeInTheDocument();
  });

  it("前受請求には「前受請求」の印を付ける", () => {
    renderTable({ billings: [billing({ billingType: "ADVANCE" })] });
    expect(screen.getByText("前受請求")).toBeInTheDocument();
  });

  it("締め請求は「締め請求」と出す", () => {
    renderTable({ billings: [billing({ mode: "PERIODIC" })] });
    expect(screen.getByText("締め請求")).toBeInTheDocument();
  });

  it("請求が無い時は、レコードが見つからない旨を出す", () => {
    renderTable({ billings: [] });
    expect(screen.getByText("レコードが見つかりません。")).toBeInTheDocument();
  });
});

describe("BillingTable: 選択と送信の出し分け", () => {
  it("選択の口が渡されない時は、チェックボックスも送信も出さない", () => {
    renderTable({ onSendEmail: undefined });
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /送信/ })).not.toBeInTheDocument();
  });

  it("選択済みの請求はチェックが入り、押すと選択の切り替えを呼ぶ", () => {
    const onSelectToggle = vi.fn();
    renderTable({ onSelectToggle, selectedBillingIds: ["BL-1"] });
    // 先頭は見出しの全選択欄。行の選択欄を見る
    const checkbox = screen.getAllByRole("checkbox")[1] as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(onSelectToggle).toHaveBeenCalledWith("BL-1");
  });

  it("一覧から送信を押すと、その請求だけを送信の対象にする", () => {
    const onSendEmail = vi.fn();
    renderTable({ onSendEmail });
    fireEvent.click(screen.getByRole("button", { name: "📧 送信" }));
    expect(onSendEmail).toHaveBeenCalledWith("BL-1");
  });
});

describe("BillingTable: 操作", () => {
  it("行をクリックすると詳細を開く", async () => {
    const props = renderTable();
    fireEvent.click(await screen.findByText("取引先1"));
    expect(props.onOpenDetail).toHaveBeenCalledWith("BL-1");
  });

  it("詳細ボタンを押しても、行のクリックは二重に動かない", () => {
    const props = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "詳細" }));
    expect(props.onOpenDetail).toHaveBeenCalledTimes(1);
  });

  it("並び替えの見出しをクリックすると、Shift の状態つきで並び替えを呼ぶ", () => {
    const onSortChange = vi.fn();
    renderTable({ onSortChange });
    fireEvent.click(screen.getByText("合計金額 (税込)"), { shiftKey: true });
    expect(onSortChange).toHaveBeenCalledWith("totalAmount", true);
  });
});
