import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AdvanceTransactionField } from "./AdvanceTransactionField";
import type { TransactionType } from "../transaction-type";

// REQ-030 手順5: 受注・発注の取引区分と前受・前払の印

function renderField(overrides: { transactionType?: TransactionType; marked?: boolean; disabled?: boolean } = {}) {
  const handlers = {
    onTransactionTypeChange: vi.fn(),
    onMarkedChange: vi.fn(),
    onMarkedAtChange: vi.fn(),
  };
  render(
    <AdvanceTransactionField
      idPrefix="so"
      advanceLabel="前受"
      markLabel="前受: 入金完了済み"
      transactionType={overrides.transactionType ?? "NORMAL"}
      marked={overrides.marked ?? false}
      markedAt=""
      disabled={overrides.disabled}
      {...handlers}
    />,
  );
  return handlers;
}

describe("AdvanceTransactionField", () => {
  it("取引区分が「通常」の時は前受の印を出さない", () => {
    renderField();
    expect(screen.getByLabelText("取引区分")).toHaveValue("NORMAL");
    expect(screen.queryByLabelText("前受: 入金完了済み")).not.toBeInTheDocument();
  });

  it("取引区分が「前受」の時は前受の印を出し、付けられる", () => {
    const h = renderField({ transactionType: "ADVANCE" });
    fireEvent.click(screen.getByLabelText("前受: 入金完了済み"));
    expect(h.onMarkedChange).toHaveBeenCalledWith(true);
  });

  it("印が付いたままの既存の「通常」の伝票は、印を出したままにする", () => {
    renderField({ marked: true });
    expect(screen.getByLabelText("前受: 入金完了済み")).toBeChecked();
    expect(screen.getByLabelText("前受の日付")).toBeInTheDocument();
  });

  it("取引区分を「通常」に戻すと、印と日付を外す", () => {
    const h = renderField({ transactionType: "ADVANCE", marked: true });
    fireEvent.change(screen.getByLabelText("取引区分"), { target: { value: "NORMAL" } });
    expect(h.onTransactionTypeChange).toHaveBeenCalledWith("NORMAL");
    expect(h.onMarkedChange).toHaveBeenCalledWith(false);
    expect(h.onMarkedAtChange).toHaveBeenCalledWith("");
  });

  it("「前受」を選んでも印は自動で付けない", () => {
    const h = renderField();
    fireEvent.change(screen.getByLabelText("取引区分"), { target: { value: "ADVANCE" } });
    expect(h.onTransactionTypeChange).toHaveBeenCalledWith("ADVANCE");
    expect(h.onMarkedChange).not.toHaveBeenCalled();
  });

  it("編集できない時は取引区分を選べない", () => {
    renderField({ disabled: true, transactionType: "ADVANCE" });
    expect(screen.getByLabelText("取引区分")).toBeDisabled();
    expect(screen.getByLabelText("前受: 入金完了済み")).toBeDisabled();
  });
});
