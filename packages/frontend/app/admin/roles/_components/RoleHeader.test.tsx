// TSK-019: RoleHeader のテスト(CSVダウンロードボタンの活性・クリック制御を確かめる)
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RoleHeader } from "./RoleHeader";

describe("RoleHeader", () => {
  it("タイトルを表示する", () => {
    render(<RoleHeader canDownload onDownloadCsv={vi.fn()} />);
    expect(screen.getByText("🛡️ 役職・ロールマスタ")).toBeInTheDocument();
  });

  it("canDownload:trueでクリックするとonDownloadCsvを呼ぶ", async () => {
    const onDownloadCsv = vi.fn();
    render(<RoleHeader canDownload onDownloadCsv={onDownloadCsv} />);
    const button = screen.getByRole("button", { name: "📥 CSVダウンロード" });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(onDownloadCsv).toHaveBeenCalledTimes(1);
  });

  it("canDownload:falseの場合はボタンが無効でクリックしてもonDownloadCsvを呼ばない", async () => {
    const onDownloadCsv = vi.fn();
    render(<RoleHeader canDownload={false} onDownloadCsv={onDownloadCsv} />);
    const button = screen.getByRole("button", { name: "📥 CSVダウンロード" });
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(onDownloadCsv).not.toHaveBeenCalled();
  });

  it("isSubmitting:trueの場合はcanDownloadがtrueでもボタンが無効になる", () => {
    render(<RoleHeader canDownload isSubmitting onDownloadCsv={vi.fn()} />);
    expect(screen.getByRole("button", { name: "📥 CSVダウンロード" })).toBeDisabled();
  });
});
