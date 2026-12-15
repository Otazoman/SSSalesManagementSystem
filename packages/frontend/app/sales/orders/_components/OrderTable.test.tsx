import { describe, it, expect, vi, afterEach } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { OrderTable } from "./OrderTable";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

// TSK-019: OrderTable のテスト(前受の印・承認済みだけ選択できる・権限による操作の出し分け・行クリック)

// 一覧の行に必要な項目だけを持つ受注(型の全項目は要らないため、一覧に渡す時に合わせる)
function order(overrides: Record<string, unknown> = {}): never {
  return {
    id: "SO-1",
    title: "受注A",
    partnerId: "P-1",
    orderDate: "2026-09-02T00:00:00.000Z",
    status: "APPROVED",
    totalAmount: 8800,
    transactionType: "NORMAL",
    isPrepaid: false,
    sourceQuoteId: null,
    attachments: [],
    salesPersonEmployeeNumber: "E-1",
    inputPersonEmployeeNumber: "E-2",
    ...overrides,
  } as never;
}

// 取引先名は by-ids(PERF-13)で読む。一覧に出ている受注の取引先の id だけが読まれる
const partners = [{ id: "P-1", name: "取引先1" }];
// 担当者の氏名は、一覧に出ている従業員番号だけを by-ids で読む(PERF-15)
const users = [
  { id: "U-1", employeeNumber: "E-1", name: "営業太郎", isActive: true },
  { id: "U-2", employeeNumber: "E-2", name: "入力花子", isActive: true },
];

function renderTable(overrides: Partial<ComponentProps<typeof OrderTable>> = {}) {
  const props = {
    orders: [order()],
    selectedOrderIds: [],
    onSelectToggle: vi.fn(),
    onTogglePage: vi.fn(),
    pageAllSelected: false,
    pageIndeterminate: false,
    onOpenEditForm: vi.fn(),
    onDeleteOrder: vi.fn(),
    onOpenPreview: vi.fn(),
    canUpdate: true,
    canDelete: true,
    ...overrides,
  } as ComponentProps<typeof OrderTable>;
  stubMasterByIds({ partners, users });
  render(<OrderTable {...props} />, { wrapper: SwrTestWrapper });
  return props;
}

describe("OrderTable: 表示", () => {
  it("取引先名・営業担当の名前・合計金額を出し、担当が無ければ未設定と出す", async () => {
    renderTable({ orders: [order({ salesPersonEmployeeNumber: "E-9", inputPersonEmployeeNumber: null })] });
    expect(await screen.findByText("取引先1")).toBeInTheDocument();
    // 営業担当は一覧に無い社員番号なので、社員番号のまま出す。入力担当は空なので未設定
    expect(await screen.findByText("E-9")).toBeInTheDocument();
    expect(screen.getAllByText("未設定")).toHaveLength(1);
    expect(screen.getByText("¥8,800")).toBeInTheDocument();
  });

  it("前受の受注は、入金前なら「前受 未入金」と出す", () => {
    renderTable({ orders: [order({ transactionType: "ADVANCE", isPrepaid: false })] });
    expect(screen.getByText("前受 未入金")).toBeInTheDocument();
  });

  it("前受の受注は、入金済みなら「前受済」と出す", () => {
    renderTable({ orders: [order({ transactionType: "ADVANCE", isPrepaid: true })] });
    expect(screen.getByText("前受済")).toBeInTheDocument();
  });

  it("承認済みの受注だけ、選択のチェックボックスを押せる", () => {
    renderTable({ orders: [order({ id: "SO-1", status: "APPROVED" }), order({ id: "SO-2", status: "DRAFT" })] });
    // 先頭は見出しの全選択欄。行の選択欄だけを見る
    const boxes = screen.getAllByRole("checkbox").slice(1);
    expect(boxes[0]).toBeEnabled();
    expect(boxes[1]).toBeDisabled();
  });

  it("受注が無い時は、レコードが見つからない旨を出す", () => {
    renderTable({ orders: [] });
    expect(screen.getByText("レコードが見つかりません。")).toBeInTheDocument();
  });
});

describe("OrderTable: 権限による操作の出し分け", () => {
  it("更新・削除の権限が無い時は、編集・削除を押せない", () => {
    renderTable({ canUpdate: false, canDelete: false });
    expect(screen.getByRole("button", { name: "編集" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "削除" })).toBeDisabled();
  });

  it("複写は、登録の権限が無い時は押せない", () => {
    renderTable({ canCreate: false, onCopyOrder: vi.fn() });
    expect(screen.getByRole("button", { name: "複写" })).toBeDisabled();
  });

  it("複写の口が渡されない時は、複写を出さない", () => {
    renderTable();
    expect(screen.queryByRole("button", { name: "複写" })).not.toBeInTheDocument();
  });
});

describe("OrderTable: 操作", () => {
  it("行をクリックすると編集画面を開く", async () => {
    const props = renderTable();
    fireEvent.click(await screen.findByText("取引先1"));
    expect(props.onOpenEditForm).toHaveBeenCalledWith("SO-1");
  });

  it("確認を押すとプレビューを開き、編集画面は開かない", () => {
    const props = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "確認" }));
    expect(props.onOpenPreview).toHaveBeenCalledWith("SO-1");
    expect(props.onOpenEditForm).not.toHaveBeenCalled();
  });

  it("削除を押すと、その受注の削除を呼ぶ", () => {
    const props = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(props.onDeleteOrder).toHaveBeenCalledWith("SO-1");
  });
});

// BUG-158: 承認待ちの変更申請がある受注は、承認済みの下に「変更申請中」を出す(承認機能が無効の時は出さない)
describe("OrderTable: 変更申請中の印(BUG-158)", () => {
  it("承認待ちの変更申請がある受注は、承認済みの下に変更申請中を出す", () => {
    renderTable({ orders: [order({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: true });
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();
    expect(screen.getByText("🟡 変更申請中")).toBeInTheDocument();
  });

  it("変更申請が無い受注には出さない", () => {
    renderTable({ orders: [order({ status: "APPROVED", hasPendingUpdateRequest: false })], approvalEnabled: true });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });

  it("承認機能が無効の時は、変更申請があっても出さない", () => {
    renderTable({ orders: [order({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: false });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });
});
