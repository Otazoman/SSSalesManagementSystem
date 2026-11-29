import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * TSK-015: 数量は「基本は整数、少数(小数3桁まで)も扱える」。数量の入力欄(type="number")には step を必ず付ける。
 * step が無いとブラウザは1刻みの整数として確かめ、フォームの送信で保存する画面では少数を保存できなくなる
 * (以前は見積・受注・売上・仕入の明細などで起きていた)。普通は step="any"(▲▼は1ずつ、少数も入力できる)。
 * 小数4桁以上はサーバーが 400 で止める(backend の platform/quantity/quantity.ts)。
 */
const APP_DIR = join(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sourceFiles(p);
    return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [p] : [];
  });
}

// 数量の入力欄とみなす名前(数量・発注点・安全在庫・最小数量・必要数・実棚数量)
const QUANTITY_NAME_RE = /[qQ]uantity|[qQ]ty\b|reorderPoint|safetyStock/;

function quantityNumberInputsWithoutStep(): string[] {
  const found: string[] = [];
  for (const file of sourceFiles(APP_DIR)) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/<input\b/g)) {
      const end = text.indexOf("/>", m.index);
      if (end === -1) continue;
      const tag = text.slice(m.index, end);
      if (!/type=\{?"number"\}?/.test(tag) || !QUANTITY_NAME_RE.test(tag)) continue;
      if (/\bstep=/.test(tag)) continue;
      const line = text.slice(0, m.index).split("\n").length;
      found.push(`${relative(APP_DIR, file).replace(/\\/g, "/")}:${line}`);
    }
  }
  return found;
}

describe("TSK-015: 数量の入力欄", () => {
  it("数量の入力欄(type=number)には step が付いている(少数も入力・保存できる)", () => {
    expect(quantityNumberInputsWithoutStep()).toEqual([]);
  });
});
