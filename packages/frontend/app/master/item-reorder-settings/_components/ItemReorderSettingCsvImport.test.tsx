// TSK-019: ItemReorderSettingCsvImport のテスト(権限・承認ON・処理中のCSV取込可否を確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ItemReorderSettingCsvImport } from "./ItemReorderSettingCsvImport";

function getFileInput(container: HTMLElement) {
  return container.querySelector("input[type=file]") as HTMLInputElement;
}

describe("ItemReorderSettingCsvImport", () => {
  it("canCreate:trueならファイル選択可能になる", () => {
    const { container } = render(
      <ItemReorderSettingCsvImport canCreate onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("CSVファイルを選択")).toBeInTheDocument();
    expect(getFileInput(container)).toBeEnabled();
  });

  it("canCreate:falseの場合はインポート不可となりinputを無効化する", () => {
    const { container } = render(
      <ItemReorderSettingCsvImport canCreate={false} onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("インポート不可")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("承認機能が有効な間は注記を表示しinputを無効化する(BUG-098)", () => {
    const { container } = render(
      <ItemReorderSettingCsvImport canCreate isWfEnabled onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("※承認機能が有効な間は利用できません")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("isSubmitting:trueの場合は処理中を表示しinputを無効化する", () => {
    const { container } = render(
      <ItemReorderSettingCsvImport canCreate isSubmitting onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("処理中...")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });
});
