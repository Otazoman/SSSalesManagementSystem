// TSK-019: UnitCsvImport のテスト(権限・編集中・承認ON時のCSV取込可否を確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UnitCsvImport } from "./UnitCsvImport";
import { UnitRecord } from "../_types";

const editingUnit: UnitRecord = { code: "PCS", name: "個", status: "active", createdBy: "EMP001", createdAt: "2026-01-01T00:00:00.000Z", updatedBy: "EMP001", updatedAt: "2026-01-01T00:00:00.000Z" };

function getFileInput(container: HTMLElement) {
  return container.querySelector("input[type=file]") as HTMLInputElement;
}

describe("UnitCsvImport", () => {
  it("canCreate:trueかつ編集中でなければファイル選択可能になる", () => {
    const { container } = render(<UnitCsvImport canCreate onImportCsv={vi.fn()} />);
    expect(screen.getByText("単位CSVファイルを選択")).toBeInTheDocument();
    expect(getFileInput(container)).toBeEnabled();
  });

  it("canCreate:falseの場合はインポート不可となりinputを無効化する", () => {
    const { container } = render(<UnitCsvImport canCreate={false} onImportCsv={vi.fn()} />);
    expect(screen.getByText("インポート不可")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("編集中の場合は編集中の注記を表示しinputを無効化する", () => {
    const { container } = render(
      <UnitCsvImport canCreate editingUnit={editingUnit} onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("※編集中は利用できません")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("承認機能が有効な間も取込可能で、仮登録で取り込む旨の注記を表示する", () => {
    const { container } = render(
      <UnitCsvImport canCreate isUnitWfEnabled onImportCsv={vi.fn()} />,
    );
    expect(
      screen.getByText(
        "承認機能が有効なため、CSV は仮登録で取り込みます。取り込んだ後に各行の編集から承認を申請してください",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("単位CSVファイルを選択")).toBeInTheDocument();
    expect(getFileInput(container)).toBeEnabled();
  });

  it("isSubmitting:trueの場合は処理中を表示する", () => {
    render(<UnitCsvImport canCreate isSubmitting onImportCsv={vi.fn()} />);
    expect(screen.getByText("処理中...")).toBeInTheDocument();
  });

  it("ファイル選択時にonImportCsvを呼ぶ", async () => {
    const onImportCsv = vi.fn();
    const { container } = render(<UnitCsvImport canCreate onImportCsv={onImportCsv} />);
    const file = new File(["code,name"], "units.csv", { type: "text/csv" });
    await userEvent.upload(getFileInput(container), file);
    expect(onImportCsv).toHaveBeenCalledTimes(1);
  });
});
