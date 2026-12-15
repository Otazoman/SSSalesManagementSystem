import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseRequisitionTable } from "./PurchaseRequisitionTable";
import { PurchaseRequisitionPreview } from "./PurchaseRequisitionPreview";
import { PurchaseRequisitionRecord } from "../_types";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** PERF-13: プレビューの取引先名・品目名は by-ids で読む */
function stubMasterByIds() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/partners/by-ids") return jsonResponse([{ id: "S-1", name: "文具商事" }]);
      if (url.pathname === "/api/products/by-ids") return jsonResponse([{ id: "ITEM1", name: "ボールペン" }]);
      return jsonResponse([]);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});
import { requisitionHeaderFixture } from "../../_test-support/requisition-api-fixtures";

// BUG-099: 購買申請の一覧に、申請日(作成日)・添付のあり/なし・内容確認を出す
function record(overrides: Partial<PurchaseRequisitionRecord> = {}): PurchaseRequisitionRecord {
  return requisitionHeaderFixture({
    id: "PR-1",
    title: "文具の購入",
    departmentSurrogateId: "dept-a",
    applicantId: "EMP001",
    requestType: "ONE_TIME",
    status: "DRAFT",
    totalAmount: 1100,
    memo: null,
    // 日本時間の 2026-11-15 08:00(UTC では前日)
    createdAt: "2026-11-14T23:00:00.000Z",
    attachments: [],
    ...overrides,
  });
}

function renderTable(requisitions: PurchaseRequisitionRecord[], onPreview = vi.fn()) {
  render(
    <PurchaseRequisitionTable
      requisitions={requisitions}
      canCreate
      canUpdate
      canDelete
      isSubmitting={false}
      onSelectEdit={vi.fn()}
      onDeleteLink={vi.fn()}
      onCopyToNewDraft={vi.fn()}
      onPreview={onPreview}
    />,
  );
  return onPreview;
}

describe("PurchaseRequisitionTable(BUG-099)", () => {
  it("申請日は入力者の後に並ぶ(BUG-104。見積の一覧と同じ順)", () => {
    renderTable([record()]);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent ?? "");
    const input = headers.findIndex((h) => h.includes("入力者"));
    expect(headers.findIndex((h) => h.includes("申請日"))).toBe(input + 1);
  });

  it("申請日(日本時間の作成日)・添付・内容確認の列を出す", () => {
    renderTable([record(), record({ id: "PR-2", attachments: [{ fileName: "見積書.pdf", storageType: "R2" }] })]);
    for (const label of ["申請日", "添付", "内容確認"]) {
      expect(screen.getByRole("columnheader", { name: new RegExp(label) })).toBeInTheDocument();
    }
    const rows = screen.getAllByRole("row");
    expect(within(rows[1]).getByText("2026-11-15")).toBeInTheDocument();
    expect(within(rows[1]).getByText("なし")).toBeInTheDocument();
    expect(within(rows[2]).getByText("📎 あり")).toBeInTheDocument();
  });

  it("合計金額の後にステータスが並ぶ(見積の一覧と同じ順)", () => {
    renderTable([record()]);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent ?? "");
    const total = headers.findIndex((h) => h.includes("合計金額"));
    expect(headers.findIndex((h) => h.includes("ステータス"))).toBe(total + 1);
  });

  it("内容確認を押すと onPreview を呼ぶ(行の編集は開かない)", async () => {
    const onPreview = renderTable([record()]);
    await userEvent.click(screen.getByRole("button", { name: "確認" }));
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ id: "PR-1" }));
  });
});

describe("PurchaseRequisitionTable(BUG-102)", () => {
  it("申請者・入力者を従業員番号から氏名で出す(引けなければ従業員番号・PERF-15)", async () => {
    // 担当者は一覧に出ている従業員番号だけを by-ids で読む
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify([{ id: "u1", employeeNumber: "E001", name: "申請花子", isActive: true }]), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
    render(
      <PurchaseRequisitionTable
        requisitions={[record({ applicantId: "E001", inputPersonEmployeeNumber: "E999" })]}
        canCreate
        canUpdate
        canDelete
        isSubmitting={false}
        onSelectEdit={vi.fn()}
        onDeleteLink={vi.fn()}
        onCopyToNewDraft={vi.fn()}
      />,
      { wrapper: SwrTestWrapper },
    );
    expect(screen.getByRole("columnheader", { name: /申請者/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /入力者/ })).toBeInTheDocument();
    const row = screen.getAllByRole("row")[1];
    expect(await within(row).findByText("申請花子")).toBeInTheDocument();
    expect(within(row).getByText("E999")).toBeInTheDocument();
  });
});

describe("PurchaseRequisitionPreview(BUG-099)", () => {
  it("件名・仕入先(マスタの名前)・申請日・明細(品目マスタの名前)・添付・合計を出す", async () => {
    stubMasterByIds();
    render(
      <SwrTestWrapper>
        <PurchaseRequisitionPreview
          requisition={record({
            partnerId: "S-1",
            partnerInputType: "MASTER",
            items: [{ itemId: "ITEM1", quantity: 2, estimatedUnitPrice: 500 }],
            attachments: [{ id: "A1", fileName: "見積書.pdf", storageType: "R2", downloadUrl: "https://example.com/a" }],
          })}
          onClose={vi.fn()}
        />
      </SwrTestWrapper>,
    );
    expect(screen.getByText("文具の購入")).toBeInTheDocument();
    expect(await screen.findByText("文具商事")).toBeInTheDocument();
    expect(screen.getByText(/2026-11-15/)).toBeInTheDocument();
    expect(await screen.findByText("ボールペン")).toBeInTheDocument();
    expect(screen.getByText("¥1,000")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /見積書\.pdf/ })).toHaveAttribute("href", "https://example.com/a");
    expect(screen.getByText("¥1,100")).toBeInTheDocument();
  });

  it("手入力の仕入先は入力した名前を出す。添付が無ければ「なし」", () => {
    render(
      <PurchaseRequisitionPreview
        requisition={record({ partnerInputType: "DIRECT", partnerName: "手入力商店" })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("手入力商店")).toBeInTheDocument();
    expect(screen.getByText("なし")).toBeInTheDocument();
  });
});

// BUG-158: 承認待ちの変更申請がある購買申請は、承認済みの下に「変更申請中」を出す(承認機能が無効の時は出さない)
describe("PurchaseRequisitionTable: 変更申請中の印(BUG-158)", () => {
  function renderWithApproval(requisitions: PurchaseRequisitionRecord[], approvalEnabled: boolean) {
    render(
      <PurchaseRequisitionTable
        requisitions={requisitions}
        canCreate
        canUpdate
        canDelete
        isSubmitting={false}
        onSelectEdit={vi.fn()}
        onDeleteLink={vi.fn()}
        onCopyToNewDraft={vi.fn()}
        onPreview={vi.fn()}
        approvalEnabled={approvalEnabled}
      />,
    );
  }

  it("承認待ちの変更申請がある購買申請は、承認済みの下に変更申請中を出す", () => {
    renderWithApproval([record({ status: "APPROVED", hasPendingUpdateRequest: true })], true);
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();
    expect(screen.getByText("🟡 変更申請中")).toBeInTheDocument();
  });

  it("変更申請が無い購買申請には出さない", () => {
    renderWithApproval([record({ status: "APPROVED", hasPendingUpdateRequest: false })], true);
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });

  it("承認機能が無効の時は、変更申請があっても出さない", () => {
    renderWithApproval([record({ status: "APPROVED", hasPendingUpdateRequest: true })], false);
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });
});
