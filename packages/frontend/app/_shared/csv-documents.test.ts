import { describe, it, expect } from "vitest";
import { splitCsvIntoDocuments, importCsvByDocument, summarizeInventoryImportMessages } from "./csv-documents";

describe("TSK-016: splitCsvIntoDocuments", () => {
  const RECEIPTS = [
    '﻿"headerId","itemId","quantity"',
    '"R1","ITEM-1","1"',
    '"R2","ITEM-2","2"',
    '"R1","ITEM-3","3"',
    '"","ITEM-4","4"',
  ].join("\r\n");

  it("headerId ごとに、見出し + その伝票の行にまとめる(最初に出てきた順。空の headerId は1行で1件)", () => {
    expect(splitCsvIntoDocuments(RECEIPTS, "headerId")).toEqual([
      '"headerId","itemId","quantity"\n"R1","ITEM-1","1"\n"R1","ITEM-3","3"',
      '"headerId","itemId","quantity"\n"R2","ITEM-2","2"',
      '"headerId","itemId","quantity"\n"","ITEM-4","4"',
    ]);
  });

  it("keyColumn が null の時は1行で1件。空の行は除く", () => {
    expect(splitCsvIntoDocuments("itemId,quantity\nA,1\n\nB,2\n", null)).toEqual(["itemId,quantity\nA,1", "itemId,quantity\nB,2"]);
  });

  it("見出しに keyColumn が無い時は、全ての行で1件", () => {
    expect(splitCsvIntoDocuments("itemId,quantity\nA,1\nB,2", "headerId")).toEqual(["itemId,quantity\nA,1\nB,2"]);
  });

  it("引用符の中の改行・カンマ・\"\" はレコードの区切りにしない", () => {
    const csv = 'headerId,memo\nR1,"1行目\n2行目, ""引用"""\nR2,x';
    expect(splitCsvIntoDocuments(csv, "headerId")).toEqual(['headerId,memo\nR1,"1行目\n2行目, ""引用"""', "headerId,memo\nR2,x"]);
  });

  it("データ行が無ければ空", () => {
    expect(splitCsvIntoDocuments("headerId,itemId\n", "headerId")).toEqual([]);
  });
});

describe("TSK-016: importCsvByDocument", () => {
  it("伝票ごとに順に送り、件数を返す", async () => {
    const sent: string[] = [];
    const count = await importCsvByDocument("itemId\nA\nB\nC", null, async (csv) => {
      sent.push(csv);
    });
    expect(count).toBe(3);
    expect(sent).toEqual(["itemId\nA", "itemId\nB", "itemId\nC"]);
  });

  it("途中で失敗したら止め、何件目で止まったかと登録済みの件数を伝える", async () => {
    const sent: string[] = [];
    await expect(
      importCsvByDocument("itemId\nA\nB\nC", null, async (csv) => {
        sent.push(csv);
        if (csv.endsWith("B")) throw new Error("在庫不足");
      }),
    ).rejects.toThrow("3件のうち2件目で止まりました(1〜1件目の1件は登録済みです): 在庫不足");
    expect(sent).toHaveLength(2);
  });

  it("1件目で失敗した時は、サーバーのエラーをそのまま伝える", async () => {
    await expect(
      importCsvByDocument("itemId\nA\nB", null, async () => {
        throw new Error("承認機能が有効なため、CSV からは取り込めません");
      }),
    ).rejects.toThrow(/^承認機能が有効なため、CSV からは取り込めません$/);
  });

  it("データ行が無ければエラー", async () => {
    await expect(importCsvByDocument("itemId\n", null, async () => undefined)).rejects.toThrow("CSVにデータ行が含まれていません");
  });
});

describe("summarizeInventoryImportMessages", () => {
  const PENDING = "承認機能が有効なため、1件を承認申請中で取り込みました。承認されると反映されます。";
  const applied = (k: number) => `承認機能が有効なため、${k}件は承認なしで反映しました。`;

  it("1件の時は、サーバーのメッセージをそのまま使う", () => {
    expect(summarizeInventoryImportMessages(1, ["CSVから 1 件の入庫を登録しました"])).toBe("CSVから 1 件の入庫を登録しました");
    expect(summarizeInventoryImportMessages(1, [PENDING])).toBe(PENDING);
  });

  it("1件でメッセージが空の時は、従来の文言", () => {
    expect(summarizeInventoryImportMessages(1, [""])).toBe("1 件の伝票を処理しました。");
  });

  it("全件が承認申請中の時は、承認申請中である旨をまとめる", () => {
    expect(summarizeInventoryImportMessages(3, [PENDING, PENDING, PENDING])).toBe(
      "3件の伝票を承認申請中で取り込みました。承認されると反映されます。",
    );
  });

  it("一部だけ承認申請中の時は、承認申請中と承認なしで反映した件数を分けて伝える", () => {
    expect(summarizeInventoryImportMessages(3, [PENDING, applied(1), applied(1)])).toBe(
      "3件の伝票を取り込みました。1件は承認申請中、2件は承認なしで反映しました。",
    );
    expect(summarizeInventoryImportMessages(2, [`${PENDING} ${applied(1)}`, PENDING])).toBe(
      "2件の伝票を承認申請中で取り込みました。承認されると反映されます。",
    );
  });

  it("承認申請中が無い時は、件数の後に最後のサーバーメッセージを付ける(従来どおり)", () => {
    expect(summarizeInventoryImportMessages(2, ["CSVから 1 件の出庫を登録しました", "CSVから 1 件の出庫を登録しました"])).toBe(
      "2 件の伝票を処理しました。CSVから 1 件の出庫を登録しました",
    );
  });
});
