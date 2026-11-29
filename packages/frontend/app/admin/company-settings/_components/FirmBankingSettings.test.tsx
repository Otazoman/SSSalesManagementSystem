// TSK-019: FirmBankingSettings のテスト(全銀フォーマットの自社口座情報の入力反映と、権限による入力可否を確かめる)
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FirmBankingSettings } from "./FirmBankingSettings";
import type { SystemSettings } from "../_types";

function makeSettings(overrides: Partial<SystemSettings> = {}) {
  return {
    fb_committer_code: "1234567890",
    fb_committer_name: "ｶﾌﾞｼｷｶﾞｲｼｬｻﾝﾌﾟﾙ",
    fb_bank_code: "0001",
    fb_bank_name: "ﾃｽﾄｷﾞﾝｺｳ",
    fb_branch_code: "001",
    fb_branch_name: "ﾎﾝﾃﾝ",
    fb_account_type: "ORDINARY",
    fb_account_number: "1234567",
    ...overrides,
  } as unknown as SystemSettings;
}

function fieldAfter(label: string) {
  return screen.getByText(label).parentElement?.querySelector("input, select") as HTMLElement;
}

describe("FirmBankingSettings", () => {
  it("既存の自社口座情報を各入力欄に表示する", () => {
    render(<FirmBankingSettings settings={makeSettings()} setSettings={vi.fn()} canWrite />);
    expect(fieldAfter("委託者コード*")).toHaveValue("1234567890");
    expect(fieldAfter("仕向銀行番号*")).toHaveValue("0001");
    expect(fieldAfter("仕向支店番号*")).toHaveValue("001");
    expect(fieldAfter("自社口座番号*")).toHaveValue("1234567");
  });

  it("委託者コードの変更をsetSettingsに反映する", () => {
    const setSettings = vi.fn();
    const settings = makeSettings();
    render(<FirmBankingSettings settings={settings} setSettings={setSettings} canWrite />);
    fireEvent.change(fieldAfter("委託者コード*"), { target: { value: "9999999999" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, fb_committer_code: "9999999999" });
  });

  it("預金種目の選択を普通/当座として反映する", () => {
    const setSettings = vi.fn();
    const settings = makeSettings();
    render(<FirmBankingSettings settings={settings} setSettings={setSettings} canWrite />);
    expect(screen.getByRole("option", { name: "普通" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "当座" })).toBeInTheDocument();

    fireEvent.change(fieldAfter("預金種目"), { target: { value: "CURRENT" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, fb_account_type: "CURRENT" });
  });

  it("canWrite:falseの場合は全ての入力を無効化する", () => {
    render(<FirmBankingSettings settings={makeSettings()} setSettings={vi.fn()} canWrite={false} />);
    expect(fieldAfter("委託者コード*")).toBeDisabled();
    expect(fieldAfter("預金種目")).toBeDisabled();
    expect(fieldAfter("自社口座番号*")).toBeDisabled();
  });
});
