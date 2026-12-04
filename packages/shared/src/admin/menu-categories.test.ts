import { describe, it, expect } from "vitest";
import { MENU_CATEGORIES, MENU_CATEGORY_KEYS } from "./menu-categories";

describe("MENU_CATEGORIES", () => {
  it("表示順(キーと見出し)が決まっている", () => {
    expect(MENU_CATEGORIES.map((c) => [c.key, c.label])).toEqual([
      ["apply_approve", "申請・承認"],
      ["daily_work", "日常業務"],
      ["analytics", "分析"],
      ["accounting", "経理・統制"],
      ["business_master", "業務マスタ設定"],
      ["system_master", "基本マスタ設定"],
      ["log", "ログ"],
    ]);
  });

  it("キーが重複せず、キーの一覧は定義と同じ順になる", () => {
    expect(new Set(MENU_CATEGORY_KEYS).size).toBe(MENU_CATEGORY_KEYS.length);
    expect(MENU_CATEGORY_KEYS).toEqual(MENU_CATEGORIES.map((c) => c.key));
  });
});
