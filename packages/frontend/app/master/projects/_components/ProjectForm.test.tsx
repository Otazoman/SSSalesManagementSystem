// TSK-019: ProjectForm のテスト(権限・承認待ち・編集モードの初期値と送信データ、送信後のリセットを確かめる)
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProjectForm } from "./ProjectForm";
import { ProjectRecord } from "../_types";

const editingProject: ProjectRecord = {
  id: "PJ-001",
  name: "本社移転",
  memo: "特記",
  startDate: "2026-04-01T00:00:00.000Z",
  endDate: "2026-09-30T00:00:00.000Z",
  status: "active",
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function setup(props: Partial<Parameters<typeof ProjectForm>[0]> = {}) {
  const onSubmit = vi.fn(async () => undefined);
  const onCancelEdit = vi.fn();
  const utils = render(
    <ProjectForm
      editingProject={null}
      onCancelEdit={onCancelEdit}
      onSubmit={onSubmit}
      canCreate
      canUpdate
      {...props}
    />,
  );
  return { onSubmit, onCancelEdit, ...utils };
}

describe("ProjectForm", () => {
  it("新規登録時は見出しと登録ボタンを表示し、キャンセルボタンは表示しない", () => {
    setup();
    expect(screen.getByText("新規個別プロジェクト登録")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "登録" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "キャンセル" })).not.toBeInTheDocument();
  });

  it("編集時は既存値を初期表示し、PJコードは変更不可で日付は日付部分のみ表示する", () => {
    setup({ editingProject });
    expect(screen.getByText("プロジェクト情報の編集")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("空欄で自動採番")).toHaveValue("PJ-001");
    expect(screen.getByPlaceholderText("空欄で自動採番")).toBeDisabled();
    expect(screen.getByPlaceholderText("例: 本社移転プロジェクト")).toHaveValue("本社移転");
    expect(screen.getByDisplayValue("2026-04-01")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2026-09-30")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
  });

  it("編集時のキャンセルボタンはonCancelEditを呼ぶ", async () => {
    const { onCancelEdit } = setup({ editingProject });
    await userEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    expect(onCancelEdit).toHaveBeenCalledTimes(1);
  });

  it("canCreate:falseの新規登録では閲覧専用となり登録ボタンが無効になる", () => {
    setup({ canCreate: false });
    expect(screen.getByText("閲覧専用")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "登録" })).toBeDisabled();
  });

  it("canUpdate:falseの編集時は閲覧専用となり保存ボタンが無効になる", () => {
    setup({ editingProject, canUpdate: false });
    expect(screen.getByText("閲覧専用")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
  });

  it("承認待ち(isProjectCurrentlyLocked)の間は入力を無効化し注意を表示する", () => {
    setup({ editingProject, isProjectCurrentlyLocked: true });
    expect(
      screen.getByText("🔒 承認待ちのため、承認されるか差し戻されるまで変更できません"),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText("例: 本社移転プロジェクト")).toBeDisabled();
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
  });

  it("承認機能が有効な間は送信ボタンの文言が申請になる", () => {
    setup({ isProjectWfEnabled: true });
    expect(screen.getByRole("button", { name: "仮登録して申請" })).toBeInTheDocument();
  });

  it("承認機能が有効な編集時は送信ボタンの文言が変更申請になる", () => {
    setup({ isProjectWfEnabled: true, editingProject });
    expect(screen.getByRole("button", { name: "変更を申請" })).toBeInTheDocument();
  });

  it("isSubmitting:trueの場合は処理中を表示し送信ボタンが無効になる", () => {
    setup({ isSubmitting: true });
    expect(screen.getByRole("button", { name: "処理中..." })).toBeDisabled();
  });

  it("入力内容をonSubmitに渡し、新規登録後は入力欄をリセットする", async () => {
    const { onSubmit, container } = setup();
    await userEvent.type(screen.getByPlaceholderText("例: 本社移転プロジェクト"), "新PJ");
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      id: "",
      name: "新PJ",
      memo: "",
      startDate: "",
      endDate: "",
    });
    await waitFor(() =>
      expect(screen.getByPlaceholderText("例: 本社移転プロジェクト")).toHaveValue(""),
    );
  });

  it("編集時の送信はリセットせず既存値のままonSubmitに渡す", async () => {
    const { onSubmit, container } = setup({ editingProject });
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      id: "PJ-001",
      name: "本社移転",
      memo: "特記",
      startDate: "2026-04-01",
      endDate: "2026-09-30",
    });
    expect(screen.getByPlaceholderText("例: 本社移転プロジェクト")).toHaveValue("本社移転");
  });
});
