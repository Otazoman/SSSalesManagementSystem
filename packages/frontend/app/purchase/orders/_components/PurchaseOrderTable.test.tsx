import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseOrderTable } from "./PurchaseOrderTable";
import { PurchaseOrderPreview } from "./PurchaseOrderPreview";
import { PurchaseOrderRecord } from "../_types";
import { purchaseOrderHeaderFixture } from "../../_test-support/order-api-fixtures";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** PERF-13: プレビューの取引先名・品目名は by-ids で読む */
function stubMasterByIds() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/partners/by-ids") return jsonResponse([{ id: "PARTNER-1", name: "部品商事" }]);
      if (url.pathname === "/api/products/by-ids") return jsonResponse([{ id: "ITEM1", name: "ネジ" }]);
      return jsonResponse([]);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

function order(overrides: Partial<PurchaseOrderRecord> = {}): PurchaseOrderRecord {
  return purchaseOrderHeaderFixture({
    id: "PO-1",
    title: "テスト発注",
    partnerId: "PARTNER-1",
    orderDate: "2026-08-01",
    status: "DRAFT",
    totalAmount: 1000,
    memo: null,
    ...overrides,
  });
}

function baseProps(overrides: Partial<Parameters<typeof PurchaseOrderTable>[0]> = {}) {
  return {
    orders: [order()],
    selectedOrderIds: [],
    onTogglePage: vi.fn(),
    pageAllSelected: false,
    pageIndeterminate: false,
    onSelectToggle: vi.fn(),
    canUpdate: true,
    canDelete: true,
    isSubmitting: false,
    onSelectEdit: vi.fn(),
    onDeleteLink: vi.fn(),
    ...overrides,
  };
}

// メール一括送信は承認済(APPROVED)の発注書PDFにのみ意味があるため、それ以外のステータスを
// チェックボックスで選択できてしまうと、選択件数は増えるのに実際は0件送信され無言で終わる
// (backend側はAPPROVED以外をfindApprovedOrdersByIdsで除外するため実害はないが、UI上の不整合)。
// 見積(QuoteTable)・受注(OrderTable)と同じ「APPROVED以外は選択チェックボックスを無効化する」
// ガードを発注にも適用したことを確認する
describe("PurchaseOrderTable: メール送信対象の選択チェックボックス", () => {
  it("DRAFT行のチェックボックスは無効化されている", () => {
    render(<PurchaseOrderTable {...baseProps({ orders: [order({ status: "DRAFT" })] })} />);
    expect(screen.getAllByRole("checkbox")[1]).toBeDisabled();
  });

  it("PENDING_APPROVAL行のチェックボックスは無効化されている", () => {
    render(<PurchaseOrderTable {...baseProps({ orders: [order({ status: "PENDING_APPROVAL" })] })} />);
    expect(screen.getAllByRole("checkbox")[1]).toBeDisabled();
  });

  it("APPROVED行のチェックボックスは選択できる", () => {
    render(<PurchaseOrderTable {...baseProps({ orders: [order({ status: "APPROVED" })] })} />);
    expect(screen.getAllByRole("checkbox")[1]).not.toBeDisabled();
  });
});

// 新規要望(2026-10-19): 一覧の「複写」ボタン
describe("PurchaseOrderTable: 複写ボタン", () => {
  it("押すとその行の発注で onCopy が呼ばれる", () => {
    const onCopy = vi.fn();
    render(<PurchaseOrderTable {...baseProps({ onCopy, canCopy: true })} />);
    screen.getByRole("button", { name: "複写" }).click();
    expect(onCopy).toHaveBeenCalledWith(expect.objectContaining({ id: "PO-1" }));
  });

  it("複写できない場合(承認機能が有効など)は押せない", () => {
    render(<PurchaseOrderTable {...baseProps({ onCopy: vi.fn(), canCopy: false })} />);
    expect(screen.getByRole("button", { name: "複写" })).toBeDisabled();
  });
});

describe("PurchaseOrderTable: BUG-095 発注日・BUG-101 内容確認", () => {
  it("発注日(日本時間の日付)と内容確認の列を出す", () => {
    render(<PurchaseOrderTable {...baseProps({ orders: [order({ orderDate: "2026-11-14T23:00:00.000Z" })] })} />);
    expect(screen.getByRole("columnheader", { name: /発注日/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /内容確認/ })).toBeInTheDocument();
    expect(within(screen.getAllByRole("row")[1]).getByText("2026-11-15")).toBeInTheDocument();
  });

  it("発注日は入力者の後に並ぶ(BUG-104。見積の一覧と同じ順)", () => {
    render(<PurchaseOrderTable {...baseProps()} />);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent ?? "");
    const input = headers.findIndex((h) => h.includes("入力者"));
    expect(headers.findIndex((h) => h.includes("発注日"))).toBe(input + 1);
  });

  it("合計金額の後にステータスが並ぶ(見積の一覧と同じ順)", () => {
    render(<PurchaseOrderTable {...baseProps()} />);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent ?? "");
    const total = headers.findIndex((h) => h.includes("合計金額"));
    expect(headers.findIndex((h) => h.includes("ステータス"))).toBe(total + 1);
  });

  it("内容確認を押すと onPreview を呼び、行の編集は開かない", async () => {
    const onPreview = vi.fn();
    const onSelectEdit = vi.fn();
    render(<PurchaseOrderTable {...baseProps({ onPreview, onSelectEdit })} />);
    await userEvent.click(screen.getByRole("button", { name: "確認" }));
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ id: "PO-1" }));
    expect(onSelectEdit).not.toHaveBeenCalled();
  });
});

describe("PurchaseOrderPreview(BUG-101)", () => {
  it("件名・仕入先・発注日・納期・元の購買申請・明細・添付・合計を出す", async () => {
    stubMasterByIds();
    render(
      <SwrTestWrapper>
      <PurchaseOrderPreview
        order={order({
          orderDate: "2026-11-01",
          deliveryDate: "2026-11-20",
          requestId: "PR-9",
          totalAmount: 2200,
          items: [{ itemId: "ITEM1", quantity: 2, unitPrice: 1000 }],
          attachments: [{ id: "A1", fileName: "仕様書.pdf", storageType: "R2", downloadUrl: "https://example.com/s" }],
        })}
        onClose={vi.fn()}
      />
      </SwrTestWrapper>,
    );
    expect(screen.getByText("テスト発注")).toBeInTheDocument();
    expect(await screen.findByText("部品商事")).toBeInTheDocument();
    expect(screen.getByText("2026-11-01 / 2026-11-20")).toBeInTheDocument();
    expect(screen.getByText("PR-9")).toBeInTheDocument();
    expect(await screen.findByText("ネジ")).toBeInTheDocument();
    expect(screen.getByText("¥2,000")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /仕様書\.pdf/ })).toHaveAttribute("href", "https://example.com/s");
    expect(screen.getByText("¥2,200")).toBeInTheDocument();
  });
});

describe("PurchaseOrderTable: BUG-102 発注担当者・入力者", () => {
  it("発注担当者・入力者を従業員番号から氏名で出す(引けなければ従業員番号・PERF-15)", async () => {
    // 担当者は一覧に出ている従業員番号だけを by-ids で読む
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify([{ id: "u1", employeeNumber: "E001", name: "購買太郎", isActive: true }]), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
    render(
      <PurchaseOrderTable
        {...baseProps({
          orders: [order({ purchasePersonEmployeeNumber: "E001", inputPersonEmployeeNumber: "E999" })],
        })}
      />,
      { wrapper: SwrTestWrapper },
    );
    expect(screen.getByRole("columnheader", { name: /発注担当者/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /入力者/ })).toBeInTheDocument();
    const row = screen.getAllByRole("row")[1];
    expect(await within(row).findByText("購買太郎")).toBeInTheDocument();
    expect(within(row).getByText("E999")).toBeInTheDocument();
  });
});

// BUG-158: 承認待ちの変更申請がある発注は、承認済みの下に「変更申請中」を出す(承認機能が無効の時は出さない)
describe("PurchaseOrderTable: 変更申請中の印(BUG-158)", () => {
  it("承認待ちの変更申請がある発注は、承認済みの下に変更申請中を出す", () => {
    render(<PurchaseOrderTable {...baseProps({ orders: [order({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: true })} />);
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();
    expect(screen.getByText("🟡 変更申請中")).toBeInTheDocument();
  });

  it("変更申請が無い発注には出さない", () => {
    render(<PurchaseOrderTable {...baseProps({ orders: [order({ status: "APPROVED", hasPendingUpdateRequest: false })], approvalEnabled: true })} />);
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });

  it("承認機能が無効の時は、変更申請があっても出さない", () => {
    render(<PurchaseOrderTable {...baseProps({ orders: [order({ status: "APPROVED", hasPendingUpdateRequest: true })], approvalEnabled: false })} />);
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });
});
