// TSK-019: TaskTableRow のテスト(承認・差戻しボタンの権限による出し分け・処理中の無効化・コメント入力と操作の受け渡し)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TaskTableRow } from "./TaskTableRow";

const TASK = {
  logId: "L-1",
  targetId: "PO-0001",
  targetName: "テスト発注",
  requestType: "発注",
  applicantId: "EMP002",
  layer: 2,
  createdAt: "2026-09-09T00:00:00.000Z",
} as unknown as Parameters<typeof TaskTableRow>[0]["task"];

function renderRow(overrides: Partial<Parameters<typeof TaskTableRow>[0]> = {}) {
  const props = {
    task: TASK,
    targetTypeName: "発注",
    isSelected: false,
    isExpanded: false,
    canUpdate: true,
    comment: "",
    isProcessing: false,
    onSelect: vi.fn(),
    onToggleExpand: vi.fn(),
    onCommentChange: vi.fn(),
    onAction: vi.fn(),
    ...overrides,
  };
  render(<TaskTableRow {...props} />);
  return props;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("TaskTableRow(操作ボタン)", () => {
  it("canUpdateがtrueなら承認・差戻しボタンを出し、それぞれ対応する操作を渡す", () => {
    const props = renderRow();

    fireEvent.click(screen.getByRole("button", { name: "承認" }));
    expect(props.onAction).toHaveBeenLastCalledWith("approve");
    fireEvent.click(screen.getByRole("button", { name: "差戻し" }));
    expect(props.onAction).toHaveBeenLastCalledWith("remand");
    expect(screen.queryByText("🔒 権限なし")).not.toBeInTheDocument();
  });

  it("canUpdateがfalseなら承認・差戻しを出さず権限なしの表示にする", () => {
    renderRow({ canUpdate: false });

    expect(screen.queryByRole("button", { name: "承認" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "差戻し" })).not.toBeInTheDocument();
    expect(screen.getByText("🔒 権限なし")).toBeInTheDocument();
  });

  it("処理中は承認・差戻しボタンを無効にする", () => {
    renderRow({ isProcessing: true });

    expect(screen.getByRole("button", { name: "承認" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "差戻し" })).toBeDisabled();
  });
});

describe("TaskTableRow(入力欄)", () => {
  it("コメント入力は onCommentChange に値を渡す", () => {
    const props = renderRow();

    fireEvent.change(screen.getByPlaceholderText("差戻し理由の記述、または承認メモ(任意)"), {
      target: { value: "金額を確認してください" },
    });
    expect(props.onCommentChange).toHaveBeenCalledWith("金額を確認してください");
  });

  it("canUpdateがfalseまたは処理中はコメント欄を無効にする", () => {
    const { unmount } = render(
      <TaskTableRow
        task={TASK}
        targetTypeName="発注"
        isSelected={false}
        isExpanded={false}
        canUpdate={false}
        comment=""
        isProcessing={false}
        onSelect={vi.fn()}
        onToggleExpand={vi.fn()}
        onCommentChange={vi.fn()}
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByPlaceholderText("差戻し理由の記述、または承認メモ(任意)")).toBeDisabled();
    unmount();

    renderRow({ isProcessing: true });
    expect(screen.getByPlaceholderText("差戻し理由の記述、または承認メモ(任意)")).toBeDisabled();
  });

  it("選択チェックボックスは isSelected を反映し、変更で onSelect を呼ぶ", () => {
    const props = renderRow({ isSelected: true });

    const checkbox = screen.getByRole("checkbox", { name: "この申請を選択" });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(props.onSelect).toHaveBeenCalledTimes(1);
  });

  it("プレビューボタンの文言は展開状態で切り替わり、押すと onToggleExpand を呼ぶ", () => {
    const props = renderRow({ isExpanded: true });

    fireEvent.click(screen.getByRole("button", { name: "▲ 閉じる" }));
    expect(props.onToggleExpand).toHaveBeenCalledTimes(1);
  });
});

describe("TaskTableRow(表示)", () => {
  it("対象の管理コード・申請種別・承認段階を表示する", () => {
    renderRow();

    expect(screen.getByText("管理コード: PO-0001")).toBeInTheDocument();
    expect(screen.getByText("申請者ユーザーID: EMP002")).toBeInTheDocument();
    expect(screen.getByText("第 2 段階審査")).toBeInTheDocument();
    expect(screen.getByText("テスト発注")).toBeInTheDocument();
  });
});
