import { describe, it, expect } from "vitest";

// any の数が増えたら失敗するテスト(bug-list 19-06)。
// 本番コード(app・lib 配下の .ts/.tsx。テストと型定義を除く)に書かれた any を種類ごとに数え、
// 下の基準値(BASELINE)を超えたら失敗する。基準値は 2026-12-02 時点の実測値。
// 型を正しく付けて any を減らしたら、基準値も減らしてよい(増やすのは避ける)。
// 増えた場合は、まず型を正しく付けてください。どうしても any が必要な場合のみ、
// 理由を添えてこの基準値を更新してください(テストを緩めるための更新は禁止)。
const BASELINE: Record<string, number> = {
  ": any": 0,
  "as any": 12,
  "any[]": 0,
  "<any>": 0,
  ", any": 0,
  other: 0,
  total: 12,
};

// 文字列・コメントを取り除き、コードだけを残す(コメントや文字列の中の any を数えないため)。
// 行コメント・ブロックコメントは中身を空白にし、文字列は中身を空にする(引用符は残す)。
// 改行は残して位置の対応を保つ。' と " の文字列は行末で打ち切る(JSX の文字や正規表現リテラル等での誤判定を抑える)。
export function stripCommentsAndStrings(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && src[j] !== c) {
        if (c !== "`" && src[j] === "\n") break;
        if (src[j] === "\\") j++;
        j++;
      }
      out += c + c;
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// 1つの any の使われ方を種類に分ける(先に出てきた条件ほど優先)
export function classifyAny(code: string, index: number): string {
  const before = code.slice(0, index).trimEnd();
  const after = code.slice(index + 3).trimStart();
  if (/\bas$/.test(before)) return "as any";
  if (after.startsWith("[")) return "any[]";
  if (before.endsWith("<") && after.startsWith(">")) return "<any>";
  if (before.endsWith("<")) return "<any>";
  if (before.endsWith(",")) return ", any";
  if (before.endsWith(":")) return ": any";
  return "other";
}

// 文字列・コメントを除いたコードから、any を種類ごとに数える
export function countAny(files: Record<string, string>): Record<string, number> {
  const counts: Record<string, number> = { total: 0 };
  for (const src of Object.values(files)) {
    const code = stripCommentsAndStrings(src);
    for (const m of code.matchAll(/(?<![.\w])any\b/g)) {
      const kind = classifyAny(code, m.index ?? 0);
      counts[kind] = (counts[kind] ?? 0) + 1;
      counts.total += 1;
    }
  }
  return counts;
}

// import.meta.glob は Vite がファイルの中身を文字列として読み込むため、実ファイルの内容をそのまま使える。
const sources = import.meta.glob(
  ["./**/*.{ts,tsx}", "../lib/**/*.{ts,tsx}", "!./**/*.test.{ts,tsx}", "!./**/*.d.ts"],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

describe("any の数(本番コード・frontend/app と lib)", () => {
  it("対象ファイルが読めている(空振りしていない)", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);
  });

  it("any の種類ごとの数が基準値を超えない", () => {
    const counts = countAny(sources);
    for (const [kind, baseline] of Object.entries(BASELINE)) {
      const actual = counts[kind] ?? 0;
      expect(
        actual,
        `any(${kind}) が ${actual} 件になり、基準 ${baseline} 件を超えました。` +
          "any を増やさず、正しい型を付けてください。どうしても any が必要な場合のみ、" +
          "理由を添えて packages/frontend/app/any-budget.test.ts の BASELINE を更新してください。",
      ).toBeLessThanOrEqual(baseline);
    }
  });
});
