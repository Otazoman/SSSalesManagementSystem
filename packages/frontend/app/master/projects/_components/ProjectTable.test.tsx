// TSK-019: ProjectTable のテスト(状態別の操作ボタン・権限による活性制御・行クリックを確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProjectTable } from "./ProjectTable";
import { ProjectRecord } from "../_types";

const projects: ProjectRecord[] = [
  {
    id: "PJ-001",
    name: "有効PJ",
    memo: "メモ1",
    startDate: "2026-04-01T00:00:00.000Z",
    endDate: null,
    status: "active",
    createdBy: "EMP001",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedBy: "EMP001",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "PJ-002",
    name: "無効PJ",
    memo: null,
    startDate: null,
    endDate: null,
    status: "suspended",
    createdBy: "EMP001",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedBy: "EMP001",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

function setup(overrides: Partial<Parameters<typeof ProjectTable>[0]> = {}) {
  const onSelectProject = vi.fn();
  const onDelete = vi.fn(async () => {});
  const onSuspend = vi.fn(async () => {});
  render(
    <ProjectTable
      projects={projects}
      onSelectProject={onSelectProject}
      onDelete={onDelete}
      onSuspend={onSuspend}
      canUpdate
      canDelete
      {...overrides}
    />,
  );
  return { onSelectProject, onDelete, onSuspend };
}

describe("ProjectTable", () => {
  it("PJコード・名称・メモを表示し、開始日は日付部分のみ表示する", () => {
    setup();
    expect(screen.getByText("PJ-001")).toBeInTheDocument();
    expect(screen.getByText("有効PJ")).toBeInTheDocument();
    expect(screen.getByText("メモ1")).toBeInTheDocument();
    expect(screen.getByText("2026-04-01")).toBeInTheDocument();
  });

  it("未設定の日付とメモは「—」を表示する", () => {
    setup();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("状態に応じたバッジを表示する", () => {
    setup();
    expect(screen.getByText("有効")).toBeInTheDocument();
    expect(screen.getByText("無効")).toBeInTheDocument();
  });

  it("suspended以外は無効化ボタン、suspendedは削除ボタンを表示する", () => {
    setup();
    expect(screen.getByRole("button", { name: "無効化" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "削除" })).toBeInTheDocument();
  });

  it("行クリックでonSelectProjectを呼ぶ", async () => {
    const { onSelectProject } = setup();
    await userEvent.click(screen.getByText("有効PJ"));
    expect(onSelectProject).toHaveBeenCalledWith(projects[0]);
  });

  it("無効化ボタンはonSuspendを呼び、行クリックへ伝播しない", async () => {
    const { onSelectProject, onSuspend } = setup();
    await userEvent.click(screen.getByRole("button", { name: "無効化" }));
    expect(onSuspend).toHaveBeenCalledWith(projects[0]);
    expect(onSelectProject).not.toHaveBeenCalled();
  });

  it("削除ボタンはonDeleteを呼ぶ", async () => {
    const { onDelete } = setup();
    await userEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(onDelete).toHaveBeenCalledWith(projects[1]);
  });

  it("canUpdate:falseの場合は変更ボタンが無効になる", () => {
    setup({ canUpdate: false });
    screen.getAllByRole("button", { name: "変更" }).forEach((btn) => expect(btn).toBeDisabled());
  });

  it("canDelete:falseの場合は無効化・削除ボタンが無効になる", () => {
    setup({ canDelete: false });
    expect(screen.getByRole("button", { name: "無効化" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "削除" })).toBeDisabled();
  });

  it("isSubmitting:trueの場合は全操作ボタンが無効になる", () => {
    setup({ isSubmitting: true });
    screen.getAllByRole("button").forEach((btn) => expect(btn).toBeDisabled());
  });
});
