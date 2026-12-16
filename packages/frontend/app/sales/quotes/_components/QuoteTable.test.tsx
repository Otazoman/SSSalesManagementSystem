import { describe, it, expect, vi, afterEach } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QuoteTable } from "./QuoteTable";
import type { QuoteRecord } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { stubMasterByIds, resetMasterByIdsForTests } from "../../_test-support/master-by-ids";

afterEach(() => resetMasterByIdsForTests());

// TSK-019: QuoteTable のテスト(版のまとめ表示・権限による操作の出し分け・ソート・チェックボックスの制限)

function quote(overrides: Partial<QuoteRecord>): QuoteRecord {
  return {
    id: "QT-2026-0001-1",
    title: "見積A",
    customerId: "P-1",
    quoteDate: "2026-09-01T00:00:00.000Z",
    validUntil: null,
    status: "APPROVED",
    totalAmount: 12000,
    taxAmount: 1200,
    memo: null,
    terms: null,
    attachments: [],
    salesPersonEmployeeNumber: "E-1",
    inputPersonEmployeeNumber: "E-2",
    ...overrides,
  } as QuoteRecord;
}

// 取引先名は by-ids(PERF-13)で読む
const partners = [{ id: "P-1", name: "取引先1" }];
// 担当者の氏名は by-ids(従業員番号で読む。PERF-15)
const users = [
  { id: "U-1", name: "営業太郎", employeeNumber: "E-1", isActive: true },
  { id: "U-2", name: "入力花子", employeeNumber: "E-2", isActive: true },
];

function renderTable(overrides: Partial<ComponentProps<typeof QuoteTable>> = {}) {
  const props = {
    quotes: [quote({})],
    selectedQuoteIds: [],
    onTogglePage: vi.fn(),
    pageAllSelected: false,
    pageIndeterminate: false,
    onSelectToggle: vi.fn(),
    onOpenEditForm: vi.fn(),
    onDeleteQuote: vi.fn(),
    onOpenPreview: vi.fn(),
    canUpdate: true,
    canDelete: true,
    ...overrides,
  };
  stubMasterByIds({ partners, users });
  render(<QuoteTable {...props} />, { wrapper: SwrTestWrapper });
  return props;
}

describe("QuoteTable: 表示", () => {
  it("同じ見積の版は1行にまとめ、版を含めた件数を出す", () => {
    renderTable({
      quotes: [quote({ id: "QT-2026-0001-1" }), quote({ id: "QT-2026-0001-2" })],
    });
    expect(screen.getByText("該当 1 件(版を含めて 2 件)")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2); // ヘッダー行 + 1行
    const versionSelect = screen.getByRole("combobox") as HTMLSelectElement;
    expect(within(versionSelect).getByRole("option", { name: "枝番: 2 (Ver.2)" })).toBeInTheDocument();
  });

  it("担当者は社員番号から名前を出し、空の時は未設定、引けない社員番号はそのまま出す", async () => {
    renderTable({ quotes: [quote({ salesPersonEmployeeNumber: "E-9", inputPersonEmployeeNumber: "" })] });
    expect(await screen.findByText("E-9")).toBeInTheDocument();
    expect(screen.getByText("未設定")).toBeInTheDocument();
    renderTable({ quotes: [quote({ salesPersonEmployeeNumber: "E-1", inputPersonEmployeeNumber: "E-2" })] });
    expect(await screen.findByText("営業太郎")).toBeInTheDocument();
    expect(screen.getByText("入力花子")).toBeInTheDocument();
  });

  it("承認機能が無効の時は、承認済みを「確定」と表示する", () => {
    renderTable({ approvalEnabled: false });
    expect(screen.getByText("🟢 確定")).toBeInTheDocument();
  });

  it("版が -9 と -10 の時は、数値として新しい -10 を主の見積として出す", async () => {
    const props = renderTable({
      quotes: [quote({ id: "QT-2026-0001-9" }), quote({ id: "QT-2026-0001-10" })],
    });
    expect(screen.getAllByRole("row")).toHaveLength(2); // ヘッダー行 + 1行
    const versionSelect = screen.getByRole("combobox") as HTMLSelectElement;
    expect(versionSelect.value).toBe("QT-2026-0001-10");
    fireEvent.click(await screen.findByText("取引先1"));
    expect(props.onOpenEditForm).toHaveBeenCalledWith("QT-2026-0001-10");
  });

  it("版が -9 と -10 の時も、版の選択肢は -10 を先頭にして並べる", () => {
    renderTable({
      quotes: [quote({ id: "QT-2026-0001-9" }), quote({ id: "QT-2026-0001-10" })],
    });
    const versionSelect = screen.getByRole("combobox") as HTMLSelectElement;
    expect(Array.from(versionSelect.options).map((o) => o.value)).toEqual([
      "QT-2026-0001-10",
      "QT-2026-0001-9",
    ]);
  });

  it("見積が無い時は、レコードが見つからない旨を出す", () => {
    renderTable({ quotes: [] });
    expect(screen.getByText("レコードが見つかりません。")).toBeInTheDocument();
  });
});

describe("QuoteTable: 権限による操作の出し分け", () => {
  it("更新・削除の権限が無い時は、編集・削除を押せない", () => {
    renderTable({ canUpdate: false, canDelete: false });
    expect(screen.getByRole("button", { name: "編集" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "削除" })).toBeDisabled();
  });

  it("登録の権限が無い時は、複写を押せない(複写の口が渡された時だけ出す)", () => {
    renderTable({ canCreate: false, onCopyQuote: vi.fn() });
    expect(screen.getByRole("button", { name: "複写" })).toBeDisabled();
  });

  it("複写の口が渡されない時は、複写を出さない", () => {
    renderTable();
    expect(screen.queryByRole("button", { name: "複写" })).not.toBeInTheDocument();
  });

  it("承認済み以外の見積は、選択のチェックボックスを押せない", () => {
    renderTable({ quotes: [quote({ status: "DRAFT" })] });
    expect(screen.getAllByRole("checkbox")[1]).toBeDisabled();
  });
});

describe("QuoteTable: 操作", () => {
  it("行をクリックすると編集画面を開く", async () => {
    const props = renderTable();
    fireEvent.click(await screen.findByText("取引先1"));
    expect(props.onOpenEditForm).toHaveBeenCalledWith("QT-2026-0001-1");
  });

  it("確認を押すとプレビューを開き、行の編集画面は開かない", () => {
    const props = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "確認" }));
    expect(props.onOpenPreview).toHaveBeenCalledWith("QT-2026-0001-1");
    expect(props.onOpenEditForm).not.toHaveBeenCalled();
  });

  it("削除を押すと、その見積の削除を呼ぶ", () => {
    const props = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(props.onDeleteQuote).toHaveBeenCalledWith("QT-2026-0001-1");
  });

  it("チェックボックスを押すと、選択の切り替えを呼ぶ", () => {
    const props = renderTable();
    fireEvent.click(screen.getAllByRole("checkbox")[1]);
    expect(props.onSelectToggle).toHaveBeenCalledWith("QT-2026-0001-1");
  });

  it("列見出しをShift+クリックすると、複合ソートとして呼ぶ", () => {
    const onSortChange = vi.fn();
    renderTable({ onSortChange });
    fireEvent.click(screen.getByText("合計金額 (税込)"), { shiftKey: true });
    expect(onSortChange).toHaveBeenCalledWith("totalAmount", true);
  });
});

// BUG-158: 承認待ちの変更申請がある見積は、承認済みの下に「変更申請中」を出す(承認機能が無効の時は出さない)
describe("QuoteTable: 変更申請中の印(BUG-158)", () => {
  it("承認待ちの変更申請がある見積は、承認済みの下に変更申請中を出す", () => {
    renderTable({ quotes: [quote({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: true });
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();
    expect(screen.getByText("🟡 変更申請中")).toBeInTheDocument();
  });

  it("変更申請が無い見積には出さない", () => {
    renderTable({ quotes: [quote({ status: "APPROVED", hasPendingUpdateRequest: false })], approvalEnabled: true });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });

  it("承認機能が無効の時は、変更申請があっても出さない", () => {
    renderTable({ quotes: [quote({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: false });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });
});
