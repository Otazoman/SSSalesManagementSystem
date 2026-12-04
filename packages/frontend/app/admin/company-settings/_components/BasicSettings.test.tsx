// TSK-019: BasicSettings のテスト(会社情報・消費税端数処理の入力反映と、権限による入力可否を確かめる)
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { BasicSettings } from "./BasicSettings";
import type { SystemSettings } from "../_types";

function makeSettings(overrides: Partial<SystemSettings> = {}) {
  return {
    company_name: "サンプル株式会社",
    site_url: "https://sms.example.com",
    company_zip: "100-0005",
    company_address: "東京都千代田区",
    company_tel: "03-0000-0000",
    company_fax: "03-0000-1111",
    company_invoice_registration_no: "T1234567890123",
    tax_rounding_mode: "floor",
    ...overrides,
  } as unknown as SystemSettings;
}

// 項目ラベル直後の入力欄を取得する(htmlFor の無いラベル用)
function fieldAfter(label: string) {
  return screen.getByText(label).parentElement?.querySelector("input, select") as HTMLElement;
}

describe("BasicSettings", () => {
  it("既存の会社情報を各入力欄に表示する", () => {
    render(<BasicSettings settings={makeSettings()} setSettings={vi.fn()} canWrite />);
    expect(fieldAfter("公式会社名称 *")).toHaveValue("サンプル株式会社");
    expect(fieldAfter("会社所在地 (住所)")).toHaveValue("東京都千代田区");
    expect(fieldAfter("登録番号 (インボイス制度)")).toHaveValue("T1234567890123");
  });

  it("会社名の変更をsetSettingsに反映する", () => {
    const setSettings = vi.fn();
    const settings = makeSettings();
    render(<BasicSettings settings={settings} setSettings={setSettings} canWrite />);
    fireEvent.change(fieldAfter("公式会社名称 *"), { target: { value: "新会社" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, company_name: "新会社" });
  });

  it("未設定のオプション項目は空欄として表示する", () => {
    render(
      <BasicSettings
        settings={makeSettings({ company_zip: undefined, company_fax: undefined, company_invoice_registration_no: undefined } as Partial<SystemSettings>)}
        setSettings={vi.fn()}
        canWrite
      />,
    );
    expect(fieldAfter("郵便番号")).toHaveValue("");
    expect(fieldAfter("FAX番号")).toHaveValue("");
    expect(fieldAfter("登録番号 (インボイス制度)")).toHaveValue("");
  });

  it("canWrite:falseの場合は全ての入力と端数処理を無効化する", () => {
    render(<BasicSettings settings={makeSettings()} setSettings={vi.fn()} canWrite={false} />);
    expect(fieldAfter("公式会社名称 *")).toBeDisabled();
    expect(fieldAfter("代表電話番号")).toBeDisabled();
    expect(screen.getByLabelText("消費税の端数処理")).toBeDisabled();
  });

  it("消費税の端数処理の選択肢を表示し、変更内容をsetSettingsに反映する", () => {
    const setSettings = vi.fn();
    const settings = makeSettings();
    render(<BasicSettings settings={settings} setSettings={setSettings} canWrite />);
    expect(screen.getByRole("option", { name: "切り捨て" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "四捨五入" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "切り上げ" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("消費税の端数処理"), { target: { value: "round" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, tax_rounding_mode: "round" });
  });

  it("年度の開始月は1月〜12月の選択肢を表示し、未設定の時は4月を選ぶ", () => {
    render(<BasicSettings settings={makeSettings()} setSettings={vi.fn()} canWrite />);
    const select = screen.getByLabelText("年度の開始月") as HTMLSelectElement;
    expect(select.options).toHaveLength(12);
    expect(screen.getByRole("option", { name: "1月" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "12月" })).toBeInTheDocument();
    expect(select).toHaveValue("4");
  });

  it("年度の開始月の変更を文字列の値としてsetSettingsに反映する", () => {
    const setSettings = vi.fn();
    const settings = makeSettings();
    render(<BasicSettings settings={settings} setSettings={setSettings} canWrite />);
    fireEvent.change(screen.getByLabelText("年度の開始月"), { target: { value: "1" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, fiscal_year_start_month: "1" });
  });

  it("不正な端数処理の値は既定(切り捨て)に丸めて保存する", () => {
    const setSettings = vi.fn();
    const settings = makeSettings();
    render(<BasicSettings settings={settings} setSettings={setSettings} canWrite />);
    fireEvent.change(screen.getByLabelText("消費税の端数処理"), { target: { value: "invalid" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, tax_rounding_mode: "floor" });
  });
});
