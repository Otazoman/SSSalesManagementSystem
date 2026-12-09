import { describe, it, expect } from "vitest";
import {
  parseCsvImportLines,
  createCsvColumnFinder,
  readCsvCell,
  csvImportLineNumbers,
  collectCsvDocumentsMissingField,
  csvSkippedDocumentsNotice,
  appendCsvNotice,
} from "./csv-import-table";

describe("parseCsvImportLines", () => {
  it("ヘッダー行とデータ行を含む行の配列を返す", () => {
    expect(parseCsvImportLines("id,title\nQ1,見積A\nQ2,見積B")).toEqual([
      ["id", "title"],
      ["Q1", "見積A"],
      ["Q2", "見積B"],
    ]);
  });

  it("データ行が無い(ヘッダーのみ・空)時は null を返す", () => {
    expect(parseCsvImportLines("id,title")).toBeNull();
    expect(parseCsvImportLines("id,title\n")).toBeNull();
    expect(parseCsvImportLines("")).toBeNull();
  });

  it("BOM付きの CSV でも先頭の列名を正しく読める", () => {
    const lines = parseCsvImportLines("﻿id,title\nQ1,A");
    expect(lines?.[0]).toEqual(["id", "title"]);
  });
});

describe("createCsvColumnFinder", () => {
  it("列名を小文字・前後の空白を除いて比べ、列番号を返す", () => {
    const find = createCsvColumnFinder([" ID ", "Partner_Id", "title"]);
    expect(find(["id"])).toBe(0);
    expect(find(["partnerid", "partner_id"])).toBe(1);
    expect(find(["TITLE"])).toBe(2);
  });

  it("候補のどれにも一致しない列は -1 を返す", () => {
    const find = createCsvColumnFinder(["id"]);
    expect(find(["memo", "memo_text"])).toBe(-1);
  });

  it("候補が複数ある時は、最初に見つかった列を返す(どちらかの名前があればよい)", () => {
    const find = createCsvColumnFinder(["partner_id", "partnerid"]);
    expect(find(["partnerid", "partner_id"])).toBe(0);
  });
});

describe("readCsvCell", () => {
  it("値を前後の空白を除いて返す", () => {
    expect(readCsvCell(["  A001 ", "x"], 0)).toBe("A001");
  });

  it("空欄(空白だけを含む)の時は null を返す", () => {
    expect(readCsvCell(["", "   "], 0)).toBeNull();
    expect(readCsvCell(["", "   "], 1)).toBeNull();
  });

  it("列番号が -1 の時(列が無い)は null を返す", () => {
    expect(readCsvCell(["A"], -1)).toBeNull();
  });

  it("行の列数より後ろの列は null を返す(行が短い CSV でも落ちない)", () => {
    expect(readCsvCell(["A"], 3)).toBeNull();
  });
});

describe("csvImportLineNumbers", () => {
  it("ヘッダーを1行目として、データ行のファイル上の行番号を返す(空行は数えない)", () => {
    expect(csvImportLineNumbers("id,name\n\nA,1\r\n  \nB,2\n")).toEqual([1, 3, 5]);
  });

  it("BOM付きでも行番号は変わらない", () => {
    expect(csvImportLineNumbers("\uFEFFid,name\nA,1\n")).toEqual([1, 2]);
  });

  it("parseCsvImportLines と行数が一致する", () => {
    const text = "id,name\n\nA,1\n\nB,2\n";
    expect(csvImportLineNumbers(text)).toHaveLength(parseCsvImportLines(text)?.length ?? 0);
  });
});

describe("collectCsvDocumentsMissingField", () => {
  it("項目が空の行を含む伝票だけを、伝票ごとの行番号つきで返す(出現順)", () => {
    const result = collectCsvDocumentsMissingField([
      { id: "Q-1", missing: false, lineNo: 2 },
      { id: "Q-2", missing: true, lineNo: 3 },
      { id: "Q-1", missing: true, lineNo: 4 },
      { id: "Q-2", missing: true, lineNo: 5 },
    ]);
    expect([...result]).toEqual([
      ["Q-2", [3, 5]],
      ["Q-1", [4]],
    ]);
  });

  it("id が空・ヘッダーの繰り返し(id)の行は対象にしない", () => {
    const result = collectCsvDocumentsMissingField([
      { id: "", missing: true, lineNo: 2 },
      { id: "id", missing: true, lineNo: 3 },
    ]);
    expect(result.size).toBe(0);
  });
});

describe("csvSkippedDocumentsNotice", () => {
  it("伝票ごとに「行番号(伝票ID)」を並べた報告文を返す", () => {
    expect(
      csvSkippedDocumentsNotice(
        "取引先が空",
        new Map([
          ["Q-0001", [3]],
          ["Q-0002", [5]],
        ]),
      ),
    ).toBe("取引先が空のため取り込まなかった行: 3行目(Q-0001)、5行目(Q-0002)");
  });

  it("同じ伝票の複数の行は、行番号を・で並べる", () => {
    expect(csvSkippedDocumentsNotice("部署が空", new Map([["PR-1", [3, 4]]]))).toBe(
      "部署が空のため取り込まなかった行: 3行目・4行目(PR-1)",
    );
  });

  it("飛ばしが無ければ空文字", () => {
    expect(csvSkippedDocumentsNotice("取引先が空", new Map())).toBe("");
  });
});

describe("appendCsvNotice", () => {
  it("報告文が空なら完了メッセージをそのまま返す", () => {
    expect(appendCsvNotice("CSVから 1 件", "")).toBe("CSVから 1 件");
  });

  it("完了メッセージの後ろに「。」で続ける", () => {
    expect(appendCsvNotice("CSVから 1 件", "取引先が空のため取り込まなかった行: 3行目(Q-1)")).toBe(
      "CSVから 1 件。取引先が空のため取り込まなかった行: 3行目(Q-1)",
    );
  });

  it("完了メッセージが「。」で終わっていれば二重にしない", () => {
    expect(appendCsvNotice("下書きで取り込みました。", "取引先が空のため取り込まなかった行: 3行目(Q-1)")).toBe(
      "下書きで取り込みました。取引先が空のため取り込まなかった行: 3行目(Q-1)",
    );
  });
});
