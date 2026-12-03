// TSK-019: AccountCsvImport のテスト(権限・編集中・承認ON時のCSV取込可否を確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AccountCsvImport } from "./AccountCsvImport";
import { accountRecordFixture } from "../_test-support/account-api-fixtures";

const editingAccount = accountRecordFixture({
  code: "1111",
  name: "現金",
  externalMappingCode: null,
  status: "active",
  memo: null,
});

function getFileInput(container: HTMLElement) {
  return container.querySelector("input[type=file]") as HTMLInputElement;
}

describe("AccountCsvImport", () => {
  it("canCreate:trueかつ編集中でなければファイル選択可能になる", () => {
    const { container } = render(<AccountCsvImport canCreate onImportCsv={vi.fn()} />);
    expect(screen.getByText("勘定科目CSVファイルを選択")).toBeInTheDocument();
    expect(getFileInput(container)).toBeEnabled();
  });

  it("canCreate:falseの場合はインポート不可となりinputを無効化する", () => {
    const { container } = render(<AccountCsvImport canCreate={false} onImportCsv={vi.fn()} />);
    expect(screen.getByText("インポート不可")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("編集中の場合は編集中の注記を表示しinputを無効化する", () => {
    const { container } = render(
      <AccountCsvImport canCreate editingAccount={editingAccount} onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("※編集中は利用できません")).toBeInTheDocument();
    expect(screen.getByText("インポート不可")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("承認機能が有効な間は注記を表示しinputを無効化する", () => {
    const { container } = render(
      <AccountCsvImport canCreate isAccountWfEnabled onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("※承認機能が有効な間は利用できません")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("承認機能が有効な間はラベルも「インポート不可」を表示し、inputの無効化と一致させる", () => {
    const { container } = render(
      <AccountCsvImport canCreate isAccountWfEnabled onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("インポート不可")).toBeInTheDocument();
    expect(screen.queryByText("勘定科目CSVファイルを選択")).not.toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });

  it("isSubmitting:trueの場合は処理中を表示しinputを無効化する", () => {
    const { container } = render(
      <AccountCsvImport canCreate isSubmitting onImportCsv={vi.fn()} />,
    );
    expect(screen.getByText("処理中...")).toBeInTheDocument();
    expect(getFileInput(container)).toBeDisabled();
  });
});
