// TSK-019: JournalPostingRuleSection のテスト(有効化・借方貸方の科目設定・品目科目の切替・税区分・権限による無効化・保存)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { JournalPostingRuleSection } from "./JournalPostingRuleSection";
import type { JournalPostingRuleRecord } from "../_types";

const ACCOUNTS = [
  { code: "1101", name: "売掛金" },
  { code: "5101", name: "仕入高" },
];

const TAX_CATEGORIES = [{ code: "TAX10", name: "課税10%", taxRate: 10 }];

function salesRule(overrides: Partial<JournalPostingRuleRecord> = {}): JournalPostingRuleRecord {
  return {
    eventType: "SALES",
    variableAccountPriority: "ITEM_MASTER_FIRST",
    variableAccountFallbackCode: null,
    prepaidAccountCode: null,
    advanceReceivedAccountCode: null,
    cashAccountCode: null,
    payableAccountCode: null,
    receivableAccountCode: null,
    taxAccountCode: null,
    enabled: false,
    memo: null,
    updatedBy: null,
    updatedAt: null,
    patterns: [
      {
        documentType: "SALE",
        lineKind: "BODY",
        debitFromItem: false,
        debitAccountCode: "1101",
        creditFromItem: true,
        creditAccountCode: null,
      },
      {
        documentType: "SALE",
        lineKind: "TAX",
        debitFromItem: false,
        debitAccountCode: "1101",
        creditFromItem: false,
        creditAccountCode: null,
      },
    ],
    ...overrides,
  } as JournalPostingRuleRecord;
}

function adjustmentRule(): JournalPostingRuleRecord {
  return {
    ...salesRule(),
    eventType: "RECEIPT_ADJUSTMENT",
    patterns: [
      {
        documentType: "FEE",
        lineKind: "BODY",
        debitFromItem: false,
        debitAccountCode: "1101",
        creditFromItem: false,
        creditAccountCode: null,
        taxCategoryCode: null,
      },
    ],
  } as unknown as JournalPostingRuleRecord;
}

function renderSection(overrides: Record<string, unknown> = {}) {
  const props = {
    eventType: "SALES" as const,
    rule: salesRule(),
    accounts: ACCOUNTS,
    taxCategories: TAX_CATEGORIES,
    saving: false,
    error: undefined,
    disabled: false,
    onChange: vi.fn(),
    onPatternChange: vi.fn(),
    onSave: vi.fn(),
    ...overrides,
  };
  render(<JournalPostingRuleSection {...props} />);
  return props;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("JournalPostingRuleSection(有効化・保存)", () => {
  it("事象名とイベント種別コードを表示する", () => {
    renderSection();

    expect(screen.getByText("売上計上(出荷確定時)")).toBeInTheDocument();
    expect(screen.getByText("SALES")).toBeInTheDocument();
  });

  it("有効化チェックを変えると enabled を onChange に渡す", () => {
    const props = renderSection();

    fireEvent.click(screen.getByLabelText("この事象の仕訳作成を有効にする"));
    expect(props.onChange).toHaveBeenCalledWith({ enabled: true });
  });

  it("保存ボタンで onSave を呼ぶ", () => {
    const props = renderSection();

    fireEvent.click(screen.getByRole("button", { name: "この事象(SALES)の設定を保存" }));
    expect(props.onSave).toHaveBeenCalledTimes(1);
  });

  it("保存中は文言が変わり保存ボタンを無効にする", () => {
    renderSection({ saving: true });

    expect(screen.getByRole("button", { name: "保存中..." })).toBeDisabled();
  });

  it("disabled(更新権限なし)のときは全入力と保存ボタンを操作不能にする", () => {
    renderSection({ disabled: true });

    expect(screen.getByLabelText("この事象の仕訳作成を有効にする")).toBeDisabled();
    expect(screen.getByLabelText("売上本体(明細の税抜金額)の借方")).toBeDisabled();
    expect(screen.getByRole("button", { name: "この事象(SALES)の設定を保存" })).toBeDisabled();
  });

  it("errorは警告として表示し、最終更新者があれば表示する", () => {
    renderSection({
      error: "科目が未設定です",
      rule: salesRule({ updatedBy: "EMP001", updatedAt: "2026-09-09T00:00:00.000Z" }),
    });

    expect(screen.getByText("⚠️ 科目が未設定です")).toBeInTheDocument();
    expect(screen.getByText(/最終更新: EMP001/)).toBeInTheDocument();
  });
});

describe("JournalPostingRuleSection(科目の設定)", () => {
  it("借方の科目を選ぶと onPatternChange に科目コードを渡し、未設定を選ぶと null を渡す", () => {
    const props = renderSection();

    const debit = screen.getByLabelText("売上本体(明細の税抜金額)の借方");
    fireEvent.change(debit, { target: { value: "5101" } });
    expect(props.onPatternChange).toHaveBeenLastCalledWith(0, { debitAccountCode: "5101" });

    fireEvent.change(debit, { target: { value: "" } });
    expect(props.onPatternChange).toHaveBeenLastCalledWith(0, { debitAccountCode: null });
  });

  it("品目の科目を使うチェックは本体の組にだけ出し、切替で creditFromItem を渡す", () => {
    const props = renderSection();

    // 本体の組には借方・貸方の両側に出る(借方=debitFromItem:false、貸方=creditFromItem:true)。消費税の組には出ない
    const checkboxes = screen.getAllByLabelText("品目の科目を使う");
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]).not.toBeChecked();
    expect(checkboxes[1]).toBeChecked();
    fireEvent.click(checkboxes[1]);
    expect(props.onPatternChange).toHaveBeenLastCalledWith(0, { creditFromItem: false });
  });

  it("品目の科目を使う側には、科目未設定時の注意文を出す", () => {
    renderSection();

    expect(screen.getByText("品目に科目が無い明細は、この科目を使います")).toBeInTheDocument();
  });

  it("品目と紐づかない事象(RECEIPT_ADJUSTMENT等)では品目の科目チェックを出さない", () => {
    renderSection({ eventType: "RECEIPT_ADJUSTMENT", rule: adjustmentRule() });

    expect(screen.queryByLabelText("品目の科目を使う")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("品目の科目の優先順位")).not.toBeInTheDocument();
  });

  it("品目と紐づく事象では科目の優先順位を選べ、変更を onChange に渡す", () => {
    const props = renderSection();

    fireEvent.change(screen.getByLabelText("品目の科目の優先順位"), {
      target: { value: "HEADER_FIRST" },
    });
    expect(props.onChange).toHaveBeenCalledWith({ variableAccountPriority: "HEADER_FIRST" });
  });
});

describe("JournalPostingRuleSection(入金・支払の差額の税区分)", () => {
  it("差額の本体の組には税の区分を選ぶ欄を出し、選択を onPatternChange に渡す", () => {
    const props = renderSection({ eventType: "RECEIPT_ADJUSTMENT", rule: adjustmentRule() });

    const taxSelect = screen.getByLabelText("振込手数料の税の区分");
    fireEvent.change(taxSelect, { target: { value: "TAX10" } });
    expect(props.onPatternChange).toHaveBeenLastCalledWith(0, { taxCategoryCode: "TAX10" });

    fireEvent.change(taxSelect, { target: { value: "" } });
    expect(props.onPatternChange).toHaveBeenLastCalledWith(0, { taxCategoryCode: null });
  });

  it("差額以外の事象には税の区分欄を出さない", () => {
    renderSection();

    expect(screen.queryByLabelText(/の税の区分$/)).not.toBeInTheDocument();
  });
});
