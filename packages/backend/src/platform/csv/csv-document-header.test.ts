import { describe, it, expect } from "vitest";
import { formatJstDate } from "shared/date/jst-date";
import {
  CSV_BILLING_PAYMENT_STATUSES,
  CSV_DOCUMENT_STATUSES,
  csvDocumentHeaderErrors,
  readCsvDocumentCode,
  readCsvDocumentDate,
} from "./csv-document-header";

const TYPES = ["SALE", "RETURN"] as const;

describe("readCsvDocumentCode", () => {
  it("空欄・空白だけは { value: null }(既定値は呼び出し側で決める)", () => {
    expect(readCsvDocumentCode("", CSV_DOCUMENT_STATUSES)).toEqual({ value: null });
    expect(readCsvDocumentCode("   ", CSV_DOCUMENT_STATUSES)).toEqual({ value: null });
    expect(readCsvDocumentCode(null, CSV_DOCUMENT_STATUSES)).toEqual({ value: null });
  });

  it("許可された値は、前後の空白を除き大文字にして返す", () => {
    expect(readCsvDocumentCode(" approved ", CSV_DOCUMENT_STATUSES)).toEqual({ value: "APPROVED" });
    expect(readCsvDocumentCode("return", TYPES)).toEqual({ value: "RETURN" });
  });

  it("許可されない値は null(行の誤り)。請求・支払の ISSUED は請求・支払の許可値にだけ入る", () => {
    expect(readCsvDocumentCode("PENDING_APPROVAL", CSV_DOCUMENT_STATUSES)).toBeNull();
    expect(readCsvDocumentCode("ISSUED", CSV_DOCUMENT_STATUSES)).toBeNull();
    expect(readCsvDocumentCode("ISSUED", CSV_BILLING_PAYMENT_STATUSES)).toEqual({ value: "ISSUED" });
    expect(readCsvDocumentCode("ADJUSTMENT", TYPES)).toBeNull();
  });
});

describe("readCsvDocumentDate", () => {
  it("空欄は null、YYYY-MM-DD と YYYY/M/D は同じ日付(UTC 0時)になる", () => {
    expect(readCsvDocumentDate(null, "orderDate")).toBeNull();
    expect(readCsvDocumentDate("2026-01-05", "orderDate")).toEqual(new Date("2026-01-05"));
    expect(readCsvDocumentDate("2026/1/5", "orderDate")).toEqual(new Date("2026-01-05"));
  });

  it("ISO 8601 の日時は、以前どおり new Date(raw) の時刻のまま保存する(日本時間の日付への変換は書き出し側)", () => {
    const value = readCsvDocumentDate("2026-12-02T16:00:00Z", "invoiceDate");
    expect(value).toEqual(new Date("2026-12-02T16:00:00Z"));
    expect(formatJstDate(value!)).toBe("2026-12-03");
  });

  it("解釈できない日付は例外(書き込みの前に csvDocumentHeaderErrors で見つける想定)", () => {
    expect(() => readCsvDocumentDate("2026-02-30", "orderDate")).toThrow("orderDateの日付「2026-02-30」は存在しない日付です");
  });
});

describe("csvDocumentHeaderErrors の日付(日時を含む)", () => {
  const errorsOf = (raw: string) => csvDocumentHeaderErrors({ rowNo: 3, status: null, dates: [{ columnName: "orderDate", raw }] });

  it("YYYY-MM-DD・YYYY/M/D・ISO 8601 の日時は誤りではない", () => {
    expect(errorsOf("2026-01-05")).toEqual([]);
    expect(errorsOf("2026/1/5")).toEqual([]);
    expect(errorsOf("2026-12-02T16:00:00Z")).toEqual([]);
    expect(errorsOf("2026-12-02T16:00:00+09:00")).toEqual([]);
  });

  it("存在しない日付(日時の日付部分を含む)と解釈できない値は、行番号つきの誤り", () => {
    expect(errorsOf("2026-02-30")).toEqual(["3行目: orderDateの日付「2026-02-30」は存在しない日付です"]);
    expect(errorsOf("2026-02-30T00:00:00Z")).toEqual(["3行目: orderDateの日付「2026-02-30T00:00:00Z」は存在しない日付です"]);
    expect(errorsOf("abc")).toEqual(["3行目: orderDateの日付「abc」を読み取れません(YYYY-MM-DD形式で入力してください)"]);
  });
});

describe("csvDocumentHeaderErrors", () => {
  it("誤りが無ければ空配列(空欄の状態・日付は誤りではない)", () => {
    expect(
      csvDocumentHeaderErrors({
        rowNo: 2,
        status: "DRAFT",
        documentType: { raw: null, allowed: TYPES },
        dates: [{ columnName: "orderDate", raw: null }, { columnName: "validUntil", raw: "2026-03-31" }],
      }),
    ).toEqual([]);
  });

  it("状態・伝票種別・日付の誤りを、行番号つきで全部並べる", () => {
    expect(
      csvDocumentHeaderErrors({
        rowNo: 4,
        status: "ARCHIVED",
        documentType: { raw: "ADJUSTMENT", allowed: TYPES },
        dates: [{ columnName: "invoiceDate", raw: "2026/02/31" }],
      }),
    ).toEqual([
      "4行目: 状態は DRAFT・APPROVED のいずれかを指定してください",
      "4行目: 伝票種別は SALE・RETURN のいずれかを指定してください",
      "4行目: invoiceDateの日付「2026/02/31」は存在しない日付です",
    ]);
  });

  it("状態の許可値を渡すと、その一覧で確かめる", () => {
    expect(csvDocumentHeaderErrors({ rowNo: 2, status: "ISSUED", allowedStatuses: CSV_BILLING_PAYMENT_STATUSES, dates: [] })).toEqual([]);
    expect(csvDocumentHeaderErrors({ rowNo: 2, status: "PENDING_APPROVAL", allowedStatuses: CSV_BILLING_PAYMENT_STATUSES, dates: [] })).toEqual([
      "2行目: 状態は DRAFT・APPROVED・ISSUED のいずれかを指定してください",
    ]);
  });
});
