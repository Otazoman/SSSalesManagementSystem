// 監査ログの保存期間の入力欄(会社設定画面)。表示・入力の反映・空欄は null(無期限)・権限による無効化を確かめる
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AuditLogRetentionSettings } from "./AuditLogRetentionSettings";
import type { SystemSettings } from "../_types";

function makeSettings(overrides: Partial<SystemSettings> = {}) {
  return { audit_log_retention_days: null, ...overrides } as unknown as SystemSettings;
}

describe("AuditLogRetentionSettings", () => {
  it("ラベルと、空欄は削除しないという説明を表示する", () => {
    render(<AuditLogRetentionSettings settings={makeSettings()} setSettings={vi.fn()} canWrite />);
    expect(screen.getByLabelText("監査ログの保存期間(日)")).toBeInTheDocument();
    expect(
      screen.getByText("空欄の場合は削除しません。毎日、期間を過ぎた監査ログを削除します。"),
    ).toBeInTheDocument();
  });

  it("保存された日数を入力欄に表示し、未設定(null)は空欄にする", () => {
    const { rerender } = render(
      <AuditLogRetentionSettings settings={makeSettings({ audit_log_retention_days: 365 })} setSettings={vi.fn()} canWrite />,
    );
    expect(screen.getByLabelText("監査ログの保存期間(日)")).toHaveValue(365);

    rerender(<AuditLogRetentionSettings settings={makeSettings()} setSettings={vi.fn()} canWrite />);
    expect(screen.getByLabelText("監査ログの保存期間(日)")).toHaveValue(null);
  });

  it("日数の入力を数値として setSettings に反映する", () => {
    const setSettings = vi.fn();
    const settings = makeSettings();
    render(<AuditLogRetentionSettings settings={settings} setSettings={setSettings} canWrite />);
    fireEvent.change(screen.getByLabelText("監査ログの保存期間(日)"), { target: { value: "90" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, audit_log_retention_days: 90 });
  });

  it("空欄にすると null(無期限)として反映する", () => {
    const setSettings = vi.fn();
    const settings = makeSettings({ audit_log_retention_days: 90 });
    render(<AuditLogRetentionSettings settings={settings} setSettings={setSettings} canWrite />);
    fireEvent.change(screen.getByLabelText("監査ログの保存期間(日)"), { target: { value: "" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, audit_log_retention_days: null });
  });

  it("canWrite:false の時は入力できない", () => {
    render(<AuditLogRetentionSettings settings={makeSettings()} setSettings={vi.fn()} canWrite={false} />);
    expect(screen.getByLabelText("監査ログの保存期間(日)")).toBeDisabled();
  });

  it("入力欄は白地・濃い文字色(CLAUDE.md §20)", () => {
    render(<AuditLogRetentionSettings settings={makeSettings()} setSettings={vi.fn()} canWrite />);
    const input = screen.getByLabelText("監査ログの保存期間(日)");
    expect(input).toHaveClass("bg-white", "text-slate-900");
    expect(screen.getByLabelText("監査ログの保存期間(日)").closest("div")?.querySelector("label")).toHaveClass("text-slate-800");
  });
});
