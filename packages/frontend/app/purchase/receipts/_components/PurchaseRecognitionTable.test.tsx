import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { PurchaseRecognitionTable } from "./PurchaseRecognitionTable";
import { recognitionHeaderFixture } from "../../_test-support/recognition-api-fixtures";
import type { PurchaseRecognitionRecord } from "../_types";

// TSK-019: PurchaseRecognitionTable のテスト(仕入一覧の表。行の操作(編集・削除・確認・赤伝の起票)の権限、赤伝の表示、並べ替えの操作を確かめる)

const rec = (overrides: Partial<PurchaseRecognitionRecord> = {}) =>
  recognitionHeaderFixture({
    id: "SR-1",
    title: "定期仕入",
    partnerId: "P-1",
    documentType: "PURCHASE",
    originalRecognitionId: null,
    purchasePersonEmployeeNumber: "E-1",
    recognitionDate: "2026-11-01T00:00:00.000Z",
    paymentStatus: "UNPAID",
    totalAmount: 1100,
    status: "APPROVED",
    ...overrides,
  });

const baseProps = {
  recognitions: [rec()] as never,
  onOpenEditForm: vi.fn(),
  onDeleteRecognition: vi.fn(),
  onOpenPreview: vi.fn(),
  canUpdate: true,
  canDelete: true,
};

function renderTable(extra: Record<string, unknown> = {}) {
  const props = {
    ...baseProps,
    onOpenEditForm: vi.fn(),
    onDeleteRecognition: vi.fn(),
    onOpenPreview: vi.fn(),
    ...extra,
  };
  render(
    <SwrTestWrapper>
      <PurchaseRecognitionTable {...(props as React.ComponentProps<typeof PurchaseRecognitionTable>)} />
    </SwrTestWrapper>,
  );
  return props;
}

// PERF-13: 仕入先の名前は表示中の仕入の取引先だけ by-ids で読む(P-1 仕入先A)
afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

describe("PurchaseRecognitionTable: 行の内容", () => {
  it("該当が無ければ、レコードが見つからないの文言を出す", () => {
    renderTable({ recognitions: [] });
    expect(screen.getByText("レコードが見つかりません。")).toBeInTheDocument();
    expect(screen.getByText("該当 0 件")).toBeInTheDocument();
  });

  it("仕入先名・担当者名を引き、日付は時刻を除いて出し、未払の支払状況を表示する", async () => {
    // 担当者は一覧に出ている従業員番号だけを by-ids で読む(PERF-15)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const body = String(input).includes("/api/users")
          ? [{ id: "u1", employeeNumber: "E-1", name: "山田", isActive: true }]
          : [{ id: "P-1", name: "仕入先A" }];
        return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
      }),
    );
    renderTable();
    await waitFor(() => expect(screen.getByText("仕入先A")).toBeInTheDocument());
    expect(await screen.findByText("山田")).toBeInTheDocument();
    expect(screen.getByText("2026-11-01")).toBeInTheDocument();
    expect(screen.getByText("未払")).toBeInTheDocument();
    expect(screen.getByText("¥1,100")).toBeInTheDocument();
  });

  it("赤伝は金額に△を付け、元の仕入の番号を出す", () => {
    renderTable({ recognitions: [rec({ id: "SR-2", documentType: "RETURN", originalRecognitionId: "SR-1", totalAmount: 300 })] });
    expect(screen.getByText("赤伝(返品)")).toBeInTheDocument();
    expect(screen.getByText("元: SR-1")).toBeInTheDocument();
    expect(screen.getByText("△¥300")).toBeInTheDocument();
  });

  it("担当者が空なら未設定、支払済なら支払済と出す", () => {
    renderTable({ recognitions: [rec({ purchasePersonEmployeeNumber: null, paymentStatus: "PAID" })] });
    expect(screen.getByText("未設定")).toBeInTheDocument();
    expect(screen.getByText("支払済")).toBeInTheDocument();
  });
});

describe("PurchaseRecognitionTable: 行の操作と権限", () => {
  it("確認を押すと、行の編集に移らず内容の確認だけを開く", () => {
    const props = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "確認" }));
    expect(props.onOpenPreview).toHaveBeenCalledWith("SR-1");
    expect(props.onOpenEditForm).not.toHaveBeenCalled();
  });

  it("行の編集を押すと編集画面を開き、削除を押すと削除を呼ぶ", () => {
    const props = renderTable();
    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    expect(props.onOpenEditForm).toHaveBeenCalledWith("SR-1");
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(props.onDeleteRecognition).toHaveBeenCalledWith("SR-1");
  });

  it("更新の権限が無いと編集を、削除の権限が無いと削除を押せない", () => {
    renderTable({ canUpdate: false, canDelete: false });
    expect(screen.getByRole("button", { name: "編集" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "削除" })).toBeDisabled();
  });
});

describe("PurchaseRecognitionTable: 赤伝の起票", () => {
  it("承認済みの通常仕入だけに「赤伝を起票」を出す", () => {
    const onIssueRedSlip = vi.fn();
    renderTable({
      onIssueRedSlip,
      canCreate: true,
      recognitions: [
        rec({ id: "SR-1", status: "APPROVED" }),
        rec({ id: "SR-2", status: "DRAFT" }),
        rec({ id: "SR-3", documentType: "RETURN", originalRecognitionId: "SR-1", status: "APPROVED" }),
      ],
    });
    const buttons = screen.getAllByRole("button", { name: "赤伝を起票" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onIssueRedSlip).toHaveBeenCalledWith("SR-1");
  });

  it("作成の権限が無いと、赤伝の起票を押せない", () => {
    renderTable({ onIssueRedSlip: vi.fn(), canCreate: false });
    expect(screen.getByRole("button", { name: "赤伝を起票" })).toBeDisabled();
  });

  it("赤伝の起票を渡さない画面では、ボタンを出さない", () => {
    renderTable();
    expect(screen.queryByRole("button", { name: "赤伝を起票" })).not.toBeInTheDocument();
  });
});

describe("PurchaseRecognitionTable: 並べ替え", () => {
  it("列見出しのクリックで並べ替えを呼び、Shift を押していれば複合ソートとして渡す", () => {
    const onSortChange = vi.fn();
    renderTable({ onSortChange, sortBy: "totalAmount", sortDirection: "desc" });

    const amount = screen.getByText("合計金額 (税込)").closest("th")!;
    expect(amount).toHaveAttribute("aria-sort", "descending");

    fireEvent.click(amount);
    expect(onSortChange).toHaveBeenLastCalledWith("totalAmount", false);

    fireEvent.click(screen.getByText("仕入日").closest("th")!, { shiftKey: true });
    expect(onSortChange).toHaveBeenLastCalledWith("recognitionDate", true);
  });

  it("並べ替えを渡さない時は、見出しを押しても何も起きない", () => {
    renderTable();
    const th = screen.getByText("仕入コード").closest("th")!;
    expect(th).not.toHaveAttribute("aria-sort");
    fireEvent.click(th);
  });
});

// BUG-158: 承認待ちの変更申請がある仕入は、承認済みの下に「変更申請中」を出す(承認機能が無効の時は出さない)
describe("PurchaseRecognitionTable: 変更申請中の印(BUG-158)", () => {
  it("承認待ちの変更申請がある仕入は、承認済みの下に変更申請中を出す", () => {
    renderTable({ recognitions: [rec({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: true });
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();
    expect(screen.getByText("🟡 変更申請中")).toBeInTheDocument();
  });

  it("変更申請が無い仕入には出さない", () => {
    renderTable({ recognitions: [rec({ status: "APPROVED", hasPendingUpdateRequest: false })], approvalEnabled: true });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });

  it("承認機能が無効の時は、変更申請があっても出さない", () => {
    renderTable({ recognitions: [rec({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: false });
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });
});
