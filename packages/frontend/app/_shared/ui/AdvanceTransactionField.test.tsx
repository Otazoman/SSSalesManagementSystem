import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AdvanceTransactionField, type AdvanceDocumentSummary } from "./AdvanceTransactionField";
import type { TransactionType } from "../transaction-type";

// REQ-030 手順5〜7: 受注・発注の取引区分と、前受の状況(前受済は前受請求の入金消込で自動で付くため、手では付けない)

function renderField(
  overrides: {
    transactionType?: TransactionType;
    settled?: boolean;
    settledAt?: string;
    advanceDocument?: AdvanceDocumentSummary | null;
    onCreateDocument?: () => void;
    canCreateDocument?: boolean;
    disabled?: boolean;
  } = {},
) {
  const onTransactionTypeChange = vi.fn();
  render(
    <AdvanceTransactionField
      idPrefix="so"
      advanceLabel="前受"
      documentLabel="前受請求"
      settlementLabel="入金"
      transactionType={overrides.transactionType ?? "NORMAL"}
      onTransactionTypeChange={onTransactionTypeChange}
      settled={overrides.settled ?? false}
      settledAt={overrides.settledAt ?? ""}
      advanceDocument={overrides.advanceDocument}
      onCreateDocument={overrides.onCreateDocument}
      canCreateDocument={overrides.canCreateDocument}
      documentHref="/sales/billing"
      disabled={overrides.disabled}
    />,
  );
  return { onTransactionTypeChange };
}

const billing: AdvanceDocumentSummary = {
  id: "BL-1",
  status: "ISSUED",
  totalAmount: 11000,
  reconciledAmount: 5000,
  reconciliationStatus: "PARTIAL",
};

describe("AdvanceTransactionField", () => {
  it("取引区分が「通常」の時は前受の状況を出さず、手で付ける印も無い", () => {
    renderField();
    expect(screen.getByLabelText("取引区分")).toHaveValue("NORMAL");
    expect(screen.queryByText(/前受: 未入金/)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("取引区分を選べる", () => {
    const { onTransactionTypeChange } = renderField();
    fireEvent.change(screen.getByLabelText("取引区分"), { target: { value: "ADVANCE" } });
    expect(onTransactionTypeChange).toHaveBeenCalledWith("ADVANCE");
  });

  it("前受の取引は「未入金」「前受済(日付)」を出す", () => {
    renderField({ transactionType: "ADVANCE" });
    expect(screen.getByText("前受: 未入金")).toBeInTheDocument();
  });

  it("前受済の時は日付を出す", () => {
    renderField({ transactionType: "ADVANCE", settled: true, settledAt: "2026-11-20" });
    expect(screen.getByText("前受済(2026-11-20)")).toBeInTheDocument();
  });

  it("保存済みで権限がある時は「前受請求を作成」を出し、押すと作る", () => {
    const onCreateDocument = vi.fn();
    renderField({ transactionType: "ADVANCE", onCreateDocument, canCreateDocument: true });
    fireEvent.click(screen.getByRole("button", { name: "前受請求を作成" }));
    expect(onCreateDocument).toHaveBeenCalled();
  });

  it("請求管理の登録の権限が無い時は「前受請求を作成」を出さない", () => {
    renderField({ transactionType: "ADVANCE", onCreateDocument: vi.fn(), canCreateDocument: false });
    expect(screen.queryByRole("button", { name: "前受請求を作成" })).not.toBeInTheDocument();
  });

  it("保存前は「保存すると前受請求を作れます」と出す", () => {
    renderField({ transactionType: "ADVANCE" });
    expect(screen.getByText("保存すると前受請求を作れます")).toBeInTheDocument();
  });

  it("前受請求を作った後は、番号と消込の状況を出し、取引区分を変えられない", () => {
    renderField({ transactionType: "ADVANCE", advanceDocument: billing, onCreateDocument: vi.fn(), canCreateDocument: true });
    expect(screen.getByRole("link", { name: "BL-1" })).toHaveAttribute("href", "/sales/billing");
    expect(screen.getByText(/消込 ¥5,000 \/ ¥11,000/)).toBeInTheDocument();
    expect(screen.getByLabelText("取引区分")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "前受請求を作成" })).not.toBeInTheDocument();
  });
});
