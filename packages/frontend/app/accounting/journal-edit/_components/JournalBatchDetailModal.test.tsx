// TSK-019: JournalBatchDetailModal のテスト(読込表示・連鎖の表示・訂正ボタンの権限による出し分け・訂正フォームの入力と送信状態)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { JournalBatchDetailModal } from "./JournalBatchDetailModal";

const ACCOUNTS = [
  { code: "1101", name: "売掛金" },
  { code: "1102", name: "売掛金(別)" },
  { code: "4101", name: "売上高" },
];

const DETAIL = {
  id: "B-1",
  chain: [
    {
      id: "B-1",
      type: "ORIGINAL",
      description: "売上計上",
      memo: "月末",
      postedAt: "2026-09-09T00:00:00.000Z",
      pairs: [
        {
          amount: 1000,
          debit: { id: "L-1", accountCode: "1101", accountName: "売掛金" },
          credit: { id: "L-2", accountCode: "4101", accountName: "売上高" },
        },
      ],
    },
  ],
} as unknown as Parameters<typeof JournalBatchDetailModal>[0]["detail"];

function renderModal(overrides: Record<string, unknown> = {}) {
  const props = {
    detail: DETAIL,
    loading: false,
    canUpdate: true,
    accounts: ACCOUNTS,
    isCorrecting: false,
    correctDescription: "売上計上",
    setCorrectDescription: vi.fn(),
    correctMemo: "",
    setCorrectMemo: vi.fn(),
    correctLines: [],
    onStartCorrecting: vi.fn(),
    onCancelCorrecting: vi.fn(),
    onCorrectLineAccountChange: vi.fn(),
    isSubmittingCorrection: false,
    onSubmitCorrection: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<JournalBatchDetailModal {...props} />);
  return props;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("JournalBatchDetailModal(表示)", () => {
  it("詳細がなく読込中でもない場合は何も表示しない", () => {
    renderModal({ detail: null, loading: false });

    expect(screen.queryByText("📝 仕訳バッチ詳細")).not.toBeInTheDocument();
  });

  it("読込中は読み込み表示を出す", () => {
    renderModal({ detail: null, loading: true });

    expect(screen.getByText("読み込み中...")).toBeInTheDocument();
  });

  it("連鎖の各バッチの種別・摘要・メモを表示する", () => {
    renderModal();

    expect(screen.getByText("元バッチ")).toBeInTheDocument();
    expect(screen.getByText("売上計上")).toBeInTheDocument();
    expect(screen.getByText("メモ: 月末")).toBeInTheDocument();
    expect(screen.getByText("B-1")).toBeInTheDocument();
  });
});

describe("JournalBatchDetailModal(訂正の開始)", () => {
  it("更新権限があり訂正中でなければ訂正ボタンを出し、押すと onStartCorrecting を呼ぶ", () => {
    const props = renderModal();

    fireEvent.click(screen.getByRole("button", { name: "✏️ この内容を訂正する" }));
    expect(props.onStartCorrecting).toHaveBeenCalledTimes(1);
  });

  it("更新権限が無ければ訂正ボタンを出さない", () => {
    renderModal({ canUpdate: false });

    expect(screen.queryByRole("button", { name: "✏️ この内容を訂正する" })).not.toBeInTheDocument();
  });

  it("訂正中は訂正ボタンではなく訂正フォームを出す", () => {
    renderModal({ isCorrecting: true });

    expect(screen.queryByRole("button", { name: "✏️ この内容を訂正する" })).not.toBeInTheDocument();
    expect(screen.getByText("訂正内容の入力(反対仕訳+訂正仕訳をセットで起票します)")).toBeInTheDocument();
  });
});

describe("JournalBatchDetailModal(訂正フォーム)", () => {
  it("摘要・メモの変更をそれぞれのセッターに渡す", () => {
    const props = renderModal({ isCorrecting: true });

    const inputs = screen.getAllByRole("textbox");
    fireEvent.change(inputs[0], { target: { value: "売上計上(修正)" } });
    fireEvent.change(inputs[1], { target: { value: "確認済み" } });

    expect(props.setCorrectDescription).toHaveBeenCalledWith("売上計上(修正)");
    expect(props.setCorrectMemo).toHaveBeenCalledWith("確認済み");
  });

  it("科目を選び直すと行IDと新しい科目コードを渡す", () => {
    const props = renderModal({ isCorrecting: true });

    fireEvent.change(screen.getByLabelText("借方の勘定科目(売掛金)"), {
      target: { value: "1102" },
    });

    expect(props.onCorrectLineAccountChange).toHaveBeenCalledWith("L-1", "1102");
  });

  it("借方・貸方それぞれに訂正前の科目を表示する", () => {
    renderModal({ isCorrecting: true });

    // 組の借方・貸方の2行分
    expect(screen.getAllByText(/訂正前:/)).toHaveLength(2);
  });

  it("キャンセルで onCancelCorrecting、起票ボタンで onSubmitCorrection を呼ぶ", () => {
    const props = renderModal({ isCorrecting: true });

    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    expect(props.onCancelCorrecting).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "反対仕訳・訂正仕訳を起票する" }));
    expect(props.onSubmitCorrection).toHaveBeenCalledTimes(1);
  });

  it("起票中は文言が変わり起票ボタンを無効にする", () => {
    renderModal({ isCorrecting: true, isSubmittingCorrection: true });

    expect(screen.getByRole("button", { name: "起票中..." })).toBeDisabled();
  });
});
