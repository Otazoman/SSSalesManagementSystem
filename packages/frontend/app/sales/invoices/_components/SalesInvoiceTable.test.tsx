import { describe, it, expect, vi, afterEach } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { SalesInvoiceTable } from "./SalesInvoiceTable";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

// TSK-019: SalesInvoiceTable のテスト(赤伝の表示と金額の符号・赤伝の起票の出し分け・権限・選択)

// 一覧の行に必要な項目だけを持つ売上(型の全項目は要らないため、一覧に渡す時に合わせる)
function invoice(overrides: Record<string, unknown> = {}): never {
  return {
    id: "SI-1",
    title: "売上A",
    partnerId: "P-1",
    invoiceDate: "2026-09-03T00:00:00.000Z",
    status: "APPROVED",
    documentType: "SALE",
    originalInvoiceId: null,
    billingStatus: "UNBILLED",
    totalAmount: 1100,
    salesPersonEmployeeNumber: "E-1",
    ...overrides,
  } as never;
}

// 取引先名は by-ids(PERF-13)で読む
const partners = [{ id: "P-1", name: "取引先1" }];
const userMaster = [{ id: "U-1", name: "営業太郎", employeeNumber: "E-1" }];

function renderTable(overrides: Partial<ComponentProps<typeof SalesInvoiceTable>> = {}) {
  const props = {
    invoices: [invoice()],
    userMaster,
    selectedInvoiceIds: [],
    onSelectToggle: vi.fn(),
    onOpenEditForm: vi.fn(),
    onDeleteInvoice: vi.fn(),
    onOpenPreview: vi.fn(),
    canUpdate: true,
    canDelete: true,
    ...overrides,
  } as ComponentProps<typeof SalesInvoiceTable>;
  stubMasterByIds({ partners });
  render(<SalesInvoiceTable {...props} />, { wrapper: SwrTestWrapper });
  return props;
}

describe("SalesInvoiceTable: 表示", () => {
  it("赤伝は種別を出し、元の売上の番号と、マイナスの印(△)付きの金額で出す", () => {
    renderTable({
      invoices: [invoice({ id: "SI-2", documentType: "RETURN", originalInvoiceId: "SI-1", totalAmount: 500 })],
    });
    expect(screen.getByText("赤伝(返品)")).toBeInTheDocument();
    expect(screen.getByText("元: SI-1")).toBeInTheDocument();
    expect(screen.getByText(/△¥500/)).toBeInTheDocument();
  });

  it("通常売上は種別の印だけを出し、金額に△を付けない", () => {
    renderTable();
    expect(screen.getByText("通常売上")).toBeInTheDocument();
    expect(screen.getByText("¥1,100")).toBeInTheDocument();
    expect(screen.queryByText(/△/)).not.toBeInTheDocument();
  });

  it("請求の状態を、請求済と未請求で出し分ける", () => {
    renderTable({ invoices: [invoice({ billingStatus: "BILLED" })] });
    expect(screen.getByText("請求済")).toBeInTheDocument();
  });

  it("売上が無い時は、レコードが見つからない旨を出す", () => {
    renderTable({ invoices: [] });
    expect(screen.getByText("レコードが見つかりません。")).toBeInTheDocument();
  });
});

describe("SalesInvoiceTable: 赤伝の起票", () => {
  it("承認済みの通常売上にだけ「赤伝を起票」を出し、押すと元の売上で起票を呼ぶ", () => {
    const onIssueRedSlip = vi.fn();
    renderTable({
      onIssueRedSlip,
      canCreate: true,
      invoices: [invoice({ id: "SI-1" }), invoice({ id: "SI-2", status: "DRAFT" }), invoice({ id: "SI-3", documentType: "RETURN" })],
    });
    const buttons = screen.getAllByRole("button", { name: "赤伝を起票" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onIssueRedSlip).toHaveBeenCalledWith("SI-1");
  });

  it("登録の権限が無い時は、赤伝の起票を押せない", () => {
    renderTable({ onIssueRedSlip: vi.fn(), canCreate: false });
    expect(screen.getByRole("button", { name: "赤伝を起票" })).toBeDisabled();
  });

  it("起票の口が渡されない時は、赤伝の起票を出さない", () => {
    renderTable();
    expect(screen.queryByRole("button", { name: "赤伝を起票" })).not.toBeInTheDocument();
  });
});

describe("SalesInvoiceTable: 権限と選択", () => {
  it("更新・削除の権限が無い時は、編集・削除を押せない", () => {
    renderTable({ canUpdate: false, canDelete: false });
    expect(screen.getByRole("button", { name: "編集" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "削除" })).toBeDisabled();
  });

  it("承認済みの売上だけ、選択のチェックボックスを押せる", () => {
    renderTable({ invoices: [invoice({ id: "SI-1" }), invoice({ id: "SI-2", status: "PENDING_APPROVAL" })] });
    // 先頭は見出しの全選択欄。行の選択欄だけを見る
    const boxes = screen.getAllByRole("checkbox").slice(1);
    expect(boxes[0]).toBeEnabled();
    expect(boxes[1]).toBeDisabled();
  });

  it("選択の口が無い時は、チェックボックスを出さない", () => {
    renderTable({ onSelectToggle: undefined });
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("行をクリックすると編集画面を開き、確認を押すとプレビューを開く", async () => {
    const props = renderTable();
    fireEvent.click(await screen.findByText("取引先1"));
    expect(props.onOpenEditForm).toHaveBeenCalledWith("SI-1");
    fireEvent.click(screen.getByRole("button", { name: "確認" }));
    expect(props.onOpenPreview).toHaveBeenCalledWith("SI-1");
  });
});

// BUG-158: 承認待ちの変更申請がある売上は、承認済みの下に「変更申請中」を出す(承認機能が無効の時は出さない)
describe("SalesInvoiceTable: 変更申請中の印(BUG-158)", () => {
  it("承認待ちの変更申請がある売上は、承認済みの下に変更申請中を出す", () => {
    renderTable({ invoices: [invoice({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: true });
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();
    expect(screen.getByText("🟡 変更申請中")).toBeInTheDocument();
  });

  it("変更申請が無い売上には出さない", () => {
    renderTable({ invoices: [invoice({ status: "APPROVED", hasPendingUpdateRequest: false })], approvalEnabled: true });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });

  it("承認機能が無効の時は、変更申請があっても出さない", () => {
    renderTable({ invoices: [invoice({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: false });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });
});
