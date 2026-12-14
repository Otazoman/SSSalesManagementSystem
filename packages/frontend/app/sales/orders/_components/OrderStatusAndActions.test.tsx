import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { OrderStatusAndActions } from "./OrderStatusAndActions";
import { OrderRecord } from "../_types";

function baseProps(overrides: Partial<Parameters<typeof OrderStatusAndActions>[0]> = {}) {
  return {
    memo: "",
    setMemo: vi.fn(),
    status: "APPROVED" as OrderRecord["status"],
    setStatus: vi.fn(),
    isSalesOrderWfEnabled: true,
    isSubmitting: false,
    editingId: "SO-1",
    onSubmitForApproval: vi.fn(),
    onSubmitApprovedEdit: vi.fn(),
    ...overrides,
  };
}

// BUG-158: 承認待ちの変更申請がある受注は、状態のバッジの横に「変更申請中」を出す(承認機能が無効の時は出さない)
describe("OrderStatusAndActions: 変更申請中の印(BUG-158)", () => {
  it("承認機能が有効で承認待ちの変更申請がある時は、承認済みの横に変更申請中を出す", () => {
    render(<OrderStatusAndActions {...baseProps({ hasPendingUpdateRequest: true })} />);
    expect(screen.getByText("🟢 承認済み")).toBeInTheDocument();
    expect(screen.getByText("🟡 変更申請中")).toBeInTheDocument();
  });

  it("変更申請が無い時は出さない", () => {
    render(<OrderStatusAndActions {...baseProps({ hasPendingUpdateRequest: false })} />);
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });

  it("承認機能が無効の時は、変更申請があっても出さない", () => {
    render(<OrderStatusAndActions {...baseProps({ isSalesOrderWfEnabled: false, hasPendingUpdateRequest: true })} />);
    expect(screen.getByText("🟢 確定")).toBeInTheDocument();
    expect(screen.queryByText("🟡 変更申請中")).not.toBeInTheDocument();
  });
});
