import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ExtractSearchForm } from "./ExtractSearchForm";
import { INITIAL_EXTRACT_FORM, type ExtractForm } from "../_lib/extract-query";

function renderForm(form: Partial<ExtractForm> = {}, canDownloadCsv = true) {
  const onChange = vi.fn();
  const onExtract = vi.fn();
  const onCsvDownload = vi.fn();
  const onClear = vi.fn();
  render(
    <ExtractSearchForm
      form={{ ...INITIAL_EXTRACT_FORM, ...form }}
      onChange={onChange}
      partners={[{ id: "P-1", name: "得意先1" }]}
      items={[{ id: "ITEM-1", name: "品目A" }]}
      busy={false}
      canDownloadCsv={canDownloadCsv}
      onExtract={onExtract}
      onCsvDownload={onCsvDownload}
      onClear={onClear}
    />,
  );
  return { onChange, onExtract, onCsvDownload, onClear };
}

describe("ExtractSearchForm", () => {
  it("種類を変えると、その種類に無い状態を外して通知する", () => {
    const { onChange } = renderForm({ type: "quotes", status: "LOST" });
    fireEvent.change(screen.getByLabelText("種類"), { target: { value: "billing" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ type: "billing", status: "" }));
  });

  it("取引先と品目を選ぶと、その ID を通知する", () => {
    const { onChange } = renderForm();
    fireEvent.change(screen.getByLabelText("取引先"), { target: { value: "P-1" } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ partnerId: "P-1" }));
    fireEvent.change(screen.getByLabelText("品目"), { target: { value: "ITEM-1" } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ itemId: "ITEM-1" }));
  });

  it("抽出ボタンと CSV ボタンで、それぞれの操作を呼ぶ", () => {
    const { onExtract, onCsvDownload } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: /抽出する/ }));
    expect(onExtract).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /CSVをダウンロード/ }));
    expect(onCsvDownload).toHaveBeenCalledTimes(1);
  });

  it("CSV ダウンロードは、出せない時(canDownloadCsv が false)は押せない", () => {
    renderForm({}, false);
    expect((screen.getByRole("button", { name: /CSVをダウンロード/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("条件をクリアを押すと、クリアの操作を呼ぶ", () => {
    const { onClear, onExtract } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onExtract).not.toHaveBeenCalled();
  });

  it("入力欄は文字色・背景を明示している(画面の文字色のルール)", () => {
    renderForm();
    for (const label of ["種類", "取引先", "品目", "状態"]) {
      const input = screen.getByLabelText(label);
      expect(input.className).toContain("bg-white");
      expect(input.className).toContain("text-slate-900");
    }
  });
});
