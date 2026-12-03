import { describe, it, expect } from "vitest";
import { formatDate } from "./JournalSourceSection";
import { formatEntryDate } from "./JournalBatchViewModal";

// BUG-043 / 19-33: 日時で保存された計上日は、日本時間の日付で表示する(UTC 16:00 は翌日の 01:00)
describe("仕訳の画面の日付(日本時間)", () => {
  it("未転記の一覧の日時は、日本時間の日付で出る", () => {
    expect(formatDate("2026-12-02T16:00:00.000Z")).toBe("2026-12-03");
  });

  it("仕訳の計上日は、日本時間の日付で出る", () => {
    expect(formatEntryDate("2026-12-02T16:00:00.000Z")).toBe("2026-12-03");
  });

  it("UTC 0時で入る日付は同じ日付で出る。不正な値はそのまま出す", () => {
    expect(formatEntryDate("2026-12-03T00:00:00.000Z")).toBe("2026-12-03");
    expect(formatEntryDate("")).toBe("-");
  });
});
