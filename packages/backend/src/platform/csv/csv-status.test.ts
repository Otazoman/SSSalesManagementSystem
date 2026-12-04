import { describe, it, expect } from "vitest";
import { csvStatusErrorMessage, readCsvStatus } from "./csv-status";

const ALLOWED = ["active", "temporary", "suspended"] as const;

describe("readCsvStatus", () => {
  it("空欄・null・空白だけは status: null(既定値は呼び出し側で決める)", () => {
    expect(readCsvStatus("", ALLOWED)).toEqual({ status: null });
    expect(readCsvStatus("   ", ALLOWED)).toEqual({ status: null });
    expect(readCsvStatus(null, ALLOWED)).toEqual({ status: null });
    expect(readCsvStatus(undefined, ALLOWED)).toEqual({ status: null });
  });

  it("許可された値は、前後の空白を除き小文字にして返す", () => {
    expect(readCsvStatus("active", ALLOWED)).toEqual({ status: "active" });
    expect(readCsvStatus("  SUSPENDED ", ALLOWED)).toEqual({ status: "suspended" });
    expect(readCsvStatus("Temporary", ALLOWED)).toEqual({ status: "temporary" });
  });

  it("許可されない値は null(行の誤り)", () => {
    expect(readCsvStatus("deleted", ALLOWED)).toBeNull();
    expect(readCsvStatus("act ive", ALLOWED)).toBeNull();
  });
});

describe("csvStatusErrorMessage", () => {
  it("行番号と許可された値の一覧を含む文言を返す", () => {
    expect(csvStatusErrorMessage(3, ALLOWED)).toBe(
      "3行目: ステータスは active・temporary・suspended のいずれかを指定してください",
    );
  });
});
