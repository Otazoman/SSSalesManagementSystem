import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ExtractSearchForm } from "./ExtractSearchForm";
import { INITIAL_EXTRACT_FORM, type ExtractForm } from "../_lib/extract-query";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

function renderForm(form: Partial<ExtractForm> = {}, canDownloadCsv = true) {
  const onChange = vi.fn();
  const onExtract = vi.fn();
  const onCsvDownload = vi.fn();
  const onClear = vi.fn();
  render(
    <ExtractSearchForm
      form={{ ...INITIAL_EXTRACT_FORM, ...form }}
      onChange={onChange}
      busy={false}
      canDownloadCsv={canDownloadCsv}
      onExtract={onExtract}
      onCsvDownload={onCsvDownload}
      onClear={onClear}
    />,
    { wrapper: SwrTestWrapper },
  );
  return { onChange, onExtract, onCsvDownload, onClear };
}

describe("ExtractSearchForm", () => {
  it("種類を変えると、その種類に無い状態を外して通知する", () => {
    const { onChange } = renderForm({ type: "quotes", status: "LOST" });
    fireEvent.change(screen.getByLabelText("種類"), { target: { value: "billing" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ type: "billing", status: "" }));
  });

  it("取引先と品目は候補検索で選び、選んだ ID を通知する(一覧は全件を読まない)", async () => {
    const fetchSpy = vi.fn(async (url: string) =>
      jsonResponse(
        String(url).startsWith("/api/partners?")
          ? [{ id: "P-1", name: "得意先1", status: "active" }]
          : [{ id: "ITEM-1", name: "品目A", status: "active" }],
      ),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { onChange } = renderForm();
    expect(fetchSpy).not.toHaveBeenCalled();

    await userEvent.type(screen.getByRole("combobox", { name: "取引先" }), "P");
    await userEvent.click(await screen.findByRole("option", { name: /得意先1/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ partnerId: "P-1" }));

    await userEvent.type(screen.getByRole("combobox", { name: "品目" }), "IT");
    await userEvent.click(await screen.findByRole("option", { name: /品目A/ }));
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
