// TSK-019: MasterCodeSettings のテスト(マスタ種別ごとの採番設定の表示・編集可否・変更時の設定反映を確かめる)
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MasterCodeSettings } from "./MasterCodeSettings";
import type { SystemSettings } from "../_types";

function makeSettings(master_code_formats: SystemSettings["master_code_formats"] = {}) {
  return { master_code_formats } as unknown as SystemSettings;
}

function rowOf(label: string) {
  return screen.getByText(label).closest("tr") as HTMLElement;
}

describe("MasterCodeSettings", () => {
  it("マスタ種別の一覧を表示し、未設定の種別は既定のプレフィックスと4桁を表示する", () => {
    render(<MasterCodeSettings settings={makeSettings()} setSettings={vi.fn()} canWrite />);
    const row = within(rowOf("取引先"));
    expect(row.getByRole("checkbox")).toBeChecked();
    expect(row.getByDisplayValue("PT")).toBeInTheDocument();
    expect(row.getByDisplayValue("4")).toBeInTheDocument();
    expect(screen.getByText("営業拠点")).toBeInTheDocument();
  });

  it("保存済みの設定があればその値を表示する", () => {
    render(
      <MasterCodeSettings
        settings={makeSettings({ products: { usePrefix: false, prefix: "XX", digitCount: 6 } })}
        setSettings={vi.fn()}
        canWrite
      />,
    );
    const row = within(rowOf("品目"));
    expect(row.getByRole("checkbox")).not.toBeChecked();
    expect(row.getByDisplayValue("6")).toBeInTheDocument();
  });

  it("プレフィックスを使わない設定の場合は文字列入力を無効化する", () => {
    render(
      <MasterCodeSettings
        settings={makeSettings({ products: { usePrefix: false, prefix: "PRD", digitCount: 4 } })}
        setSettings={vi.fn()}
        canWrite
      />,
    );
    expect(within(rowOf("品目")).getByDisplayValue("PRD")).toBeDisabled();
  });

  it("canWrite:falseの場合は全ての入力を無効化する", () => {
    render(<MasterCodeSettings settings={makeSettings()} setSettings={vi.fn()} canWrite={false} />);
    expect(within(rowOf("取引先")).getByRole("checkbox")).toBeDisabled();
    expect(within(rowOf("取引先")).getByDisplayValue("PT")).toBeDisabled();
    expect(within(rowOf("取引先")).getByDisplayValue("4")).toBeDisabled();
  });

  it("プレフィックスのチェックを外すとusePrefixをfalseにしたsettingsを渡す", async () => {
    const setSettings = vi.fn();
    render(<MasterCodeSettings settings={makeSettings()} setSettings={setSettings} canWrite />);
    await userEvent.click(within(rowOf("倉庫")).getByRole("checkbox"));
    expect(setSettings).toHaveBeenCalledTimes(1);
    const next = setSettings.mock.calls[0][0] as SystemSettings;
    expect(next.master_code_formats.warehouses).toEqual({
      usePrefix: false,
      prefix: "WH",
      digitCount: 4,
    });
  });

  it("桁数を変更すると既存の他種別の設定を保ったまま反映する", () => {
    const setSettings = vi.fn();
    const settings = makeSettings({ partners: { usePrefix: true, prefix: "CU", digitCount: 4 } });
    render(<MasterCodeSettings settings={settings} setSettings={setSettings} canWrite />);
    // 設定は親が保持する前提のため(setSettingsはモック)、値の変化は change で直接発火する
    const digitInput = within(rowOf("プロジェクト")).getByRole("spinbutton");
    fireEvent.change(digitInput, { target: { value: "7" } });

    const last = setSettings.mock.calls.at(-1)?.[0] as SystemSettings;
    expect(last.master_code_formats.projects).toMatchObject({ prefix: "PJ", digitCount: 7 });
    expect(last.master_code_formats.partners).toEqual({ usePrefix: true, prefix: "CU", digitCount: 4 });
  });

  it("プレフィックス文字列を変更するとprefixを反映する", async () => {
    const setSettings = vi.fn();
    render(<MasterCodeSettings settings={makeSettings()} setSettings={setSettings} canWrite />);
    const prefixInput = within(rowOf("営業拠点")).getByDisplayValue("BL");
    await userEvent.type(prefixInput, "Z");
    const last = setSettings.mock.calls.at(-1)?.[0] as SystemSettings;
    expect(last.master_code_formats.business_locations).toMatchObject({ prefix: "BLZ" });
  });
});
