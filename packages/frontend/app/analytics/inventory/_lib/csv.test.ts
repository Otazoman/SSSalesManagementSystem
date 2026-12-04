import { describe, it, expect, vi, afterEach } from "vitest";
import { downloadCsv, toCsvText } from "./csv";

describe("toCsvText", () => {
  it("見出しと行を CRLF でつなぎ、空欄は空文字、カンマ・改行・引用符を含む値は引用符で囲む", () => {
    const csv = toCsvText(["名前", "数量", "メモ"], [
      ["品目A", 3, null],
      ['品目"B"', 1.5, "改行\nあり"],
      ["カンマ,入り", undefined, "x"],
    ]);
    expect(csv).toBe(
      ['名前,数量,メモ', '品目A,3,', '"品目""B""",1.5,"改行\nあり"', '"カンマ,入り",,x'].join("\r\n"),
    );
  });
});

describe("downloadCsv", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("BOM 付きの CSV の Blob を作り、指定した名前でダウンロードする", async () => {
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:test");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    downloadCsv("在庫_2026-12-04.csv", "a,b");

    const blob = (createObjectURL.mock.calls as unknown as [Blob][])[0][0];
    expect(blob.type).toBe("text/csv;charset=utf-8");
    // BOM(3バイト)の後に本文(3バイト)が続く
    expect(blob.size).toBe(6);
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:test");
    vi.unstubAllGlobals();
  });
});
