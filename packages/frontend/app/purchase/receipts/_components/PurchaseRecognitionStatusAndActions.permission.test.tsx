import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { PurchaseRecognitionStatusAndActions } from "./PurchaseRecognitionStatusAndActions";

// TSK-020: 仕入のフォームは、権限が無い時は参照だけの表示にする
describe("PurchaseRecognitionStatusAndActions: 画面の権限", () => {
  const common = {
    memo: "",
    setMemo: vi.fn(),
    setStatus: vi.fn(),
    isSubmitting: false,
    onSubmitForApproval: vi.fn(),
    onSubmitApprovedEdit: vi.fn(),
  };

  it("更新の権限が無い時は、保存・承認の申請を出さず、ステータスも選べない", () => {
    render(
      <PurchaseRecognitionStatusAndActions
        {...common}
        status="DRAFT"
        isPurchaseRecognitionWfEnabled={false}
        editingId="PR-1"
        isReadOnly
      />,
    );
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByText("仕入を変更する権限が無いため、参照だけの表示です。")).toBeInTheDocument();
  });

  it("権限がある時は、今までどおり保存できる", () => {
    render(
      <PurchaseRecognitionStatusAndActions {...common} status="DRAFT" isPurchaseRecognitionWfEnabled={false} editingId="PR-1" />,
    );
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
  });
});
