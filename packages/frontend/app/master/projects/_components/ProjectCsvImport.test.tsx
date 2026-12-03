// TSK-019: ProjectCsvImport のテスト(権限・編集中・承認ON時のCSV取込可否を確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ProjectCsvImport } from "./ProjectCsvImport";
import { ProjectRecord } from "../_types";

const editingProject: ProjectRecord = {
  id: "PJ-001",
  name: "テストPJ",
  memo: null,
  startDate: null,
  endDate: null,
  status: "active",
  createdBy: "EMP001",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "EMP001",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function getFileInput(container: HTMLElement) {
  return container.querySelector("input[type=file]") as HTMLInputElement;
}

describe("ProjectCsvImport", () => {
  it("canCreate:trueかつ編集中でなければファイル選択可能になる", () => {
    const { container } = render(<ProjectCsvImport canCreate onImportCsv={vi.fn()} />);
    expect(screen.getByText("プロジェクトCSVファイルを選択")).toBeInTheDocument();
    expect(getFileInput(container)).toBeEnabled();
  });

  it("canCreate:falseの場合はインポート不可となりinputを無効化する", () => {
    const { container } = render(<ProjectCsvImport canCreate={false} onImportCsv={vi.fn()} />);
    expect(screen.getByText("インポート不可")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("編集中(editingProject指定)の場合は編集中の注記を表示しinputを無効化する", () => {
    const { container } = render(
      <ProjectCsvImport canCreate editingProject={editingProject} onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("※編集中は利用できません")).toBeInTheDocument();
    expect(screen.getByText("インポート不可")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("承認機能が有効な間は注記を表示しinputを無効化する(BUG-097)", () => {
    const { container } = render(
      <ProjectCsvImport canCreate isProjectWfEnabled onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("※承認機能が有効な間は利用できません")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("承認機能が有効な間はラベルも「インポート不可」を表示し、inputの無効化と一致させる", () => {
    const { container } = render(
      <ProjectCsvImport canCreate isProjectWfEnabled onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("インポート不可")).toBeInTheDocument();
    expect(screen.queryByText("プロジェクトCSVファイルを選択")).not.toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("isSubmitting:trueの場合は処理中を表示しinputを無効化する", () => {
    const { container } = render(
      <ProjectCsvImport canCreate isSubmitting onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("処理中...")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("ヘッダー例を表示する", () => {
    render(<ProjectCsvImport canCreate onImportCsv={vi.fn()} />);
    expect(screen.getByText("id,name,status,startDate,endDate,memo")).toBeInTheDocument();
  });
});
