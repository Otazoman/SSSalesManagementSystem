#!/usr/bin/env node
// D1 の書き出し(wrangler d1 export)の SQL を、D1 に取り込める順番に並べ直す。
//
// 書き出した SQL は、テーブルの名前の順(アルファベット順)で並んでいる。子テーブルの INSERT が
// 親テーブルの CREATE TABLE より前に来るため、そのままでは「no such table」で失敗する。
// そこで、次の順番に並べ直す(2026-12-04 に Staging で練習して確かめた):
//   0. PRAGMA foreign_keys = OFF;(この スクリプトが先頭に足す)
//   1. 書き出しの中の PRAGMA(defer_foreign_keys など)
//   2. CREATE TABLE
//   3. INSERT
//   4. sqlite_sequence の DELETE と INSERT(対で、元の順番のまま)
//   5. CREATE INDEX / UNIQUE INDEX / TRIGGER / VIEW
//   6. そのほか(元の順番のまま)
// 外部キーは、取り込みの間だけ OFF にする。defer_foreign_keys だけでは、コミットの時に
// 「FOREIGN KEY constraint failed」で失敗したため。
//
// 入力は変更しない。出力先が既にあるときは上書きしない。
// 文の中身(データ)は表示しない。表示するのは件数だけ。
//
// 使い方(リポジトリのルートから):
//   node infra/scripts/d1-reorder-export.mjs <入力.sql> <出力.sql>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FOREIGN_KEYS_OFF = "PRAGMA foreign_keys = OFF;";

// 並べる順番。キーは分類の名前、ラベルは件数の表示に使う
const CATEGORIES = [
  { key: "pragma", label: "PRAGMA" },
  { key: "createTable", label: "CREATE TABLE" },
  { key: "insert", label: "INSERT" },
  { key: "sequence", label: "sqlite_sequence(DELETE・INSERT)" },
  { key: "index", label: "INDEX・TRIGGER・VIEW" },
  { key: "other", label: "そのほか" },
];

/** 文の先頭にある空白・-- のコメント・/* *\/ のコメントを取り除いた文字列(分類の判定に使う) */
function stripLeadingComments(statement) {
  return statement.replace(/^(?:\s+|--[^\n]*|\/\*[\s\S]*?\*\/)+/, "");
}

/** 単語を構成する文字か(英数字・_・$・日本語などの文字) */
function isWordChar(ch) {
  return /[\p{L}\p{N}_$]/u.test(ch);
}

/** text[start] の引用符(' " `)で始まる文字列・識別子の終わりの次の位置を返す。二重の引用符は1文字として扱う */
function skipQuoted(text, start, quote) {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === quote) {
      if (text[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return text.length;
}

/**
 * SQL を文ごとに分ける。引用符・識別子・コメントの中の ; では分けない。
 * CREATE TRIGGER の本体(BEGIN ... END;)の中の ; では分けない。
 * 本体の中の CASE ... END は、トリガーの END として数えない。
 * 返す各文は、末尾の ; を含む(末尾に ; が無い文は、残りの文字列として返す)。
 * コメントと空白だけの部分は、文として返さない。
 */
export function splitStatements(text) {
  const statements = [];
  let statementStart = 0;
  let i = 0;

  // 今の文の状態
  let inTrigger = false; // CREATE TRIGGER の文か
  let firstWords = []; // 文の先頭の単語(最大3つ。CREATE TRIGGER の判定に使う)
  let caseDepth = 0; // トリガーの本体の中の CASE の入れ子の深さ
  let lastIsTriggerEnd = false; // 直前の意味のある字句が、トリガーの本体を閉じる END か
  let word = "";

  const pushStatement = (end) => {
    const piece = text.slice(statementStart, end);
    if (stripLeadingComments(piece) !== "") statements.push(piece.trim());
  };

  const resetStatement = (next) => {
    statementStart = next;
    inTrigger = false;
    firstWords = [];
    caseDepth = 0;
    lastIsTriggerEnd = false;
  };

  // 単語が終わったときの処理
  const flushWord = () => {
    if (word === "") return;
    const w = word.toUpperCase();
    word = "";
    if (firstWords.length < 3) firstWords.push(w);
    const [first, second, third] = firstWords;
    if (first === "CREATE" && (second === "TRIGGER" || ((second === "TEMP" || second === "TEMPORARY") && third === "TRIGGER"))) {
      inTrigger = true;
    }
    if (w === "CASE") {
      caseDepth++;
      lastIsTriggerEnd = false;
    } else if (w === "END") {
      if (caseDepth > 0) {
        caseDepth--;
        lastIsTriggerEnd = false;
      } else {
        lastIsTriggerEnd = true;
      }
    } else {
      lastIsTriggerEnd = false;
    }
  };

  // 単語以外の意味のある字句(記号・文字列・引用符の識別子など)
  const markOther = () => {
    flushWord();
    lastIsTriggerEnd = false;
  };

  while (i < text.length) {
    const ch = text[i];

    if (isWordChar(ch)) {
      word += ch;
      i++;
      continue;
    }
    flushWord();

    if (/\s/.test(ch)) {
      i++;
    } else if (ch === "-" && text[i + 1] === "-") {
      // 行のコメント(改行の直前まで)
      const nl = text.indexOf("\n", i);
      i = nl < 0 ? text.length : nl;
    } else if (ch === "/" && text[i + 1] === "*") {
      // ブロックのコメント
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (ch === "'" || ch === '"' || ch === "`") {
      i = skipQuoted(text, i, ch);
      markOther();
    } else if (ch === "[") {
      // [角かっこ] の識別子(二重にする書き方は無い)
      const end = text.indexOf("]", i + 1);
      i = end < 0 ? text.length : end + 1;
      markOther();
    } else if (ch === ";") {
      if (!inTrigger || lastIsTriggerEnd) {
        pushStatement(i + 1);
        resetStatement(i + 1);
      } else {
        // トリガーの本体の中の ; は、文の区切りではない
        markOther();
      }
      i++;
    } else {
      markOther();
      i++;
    }
  }
  flushWord();
  pushStatement(text.length);
  return statements;
}

/** 文を分類する。返り値は CATEGORIES の key */
export function classifyStatement(statement) {
  const head = stripLeadingComments(statement);
  if (/^PRAGMA\b/i.test(head)) return "pragma";
  if (/^CREATE\s+TABLE\b/i.test(head)) return "createTable";
  if (/^DELETE\s+FROM\s+["`[]?sqlite_sequence["`\]]?\b/i.test(head)) return "sequence";
  if (/^INSERT\s+(OR\s+\w+\s+)?INTO\s+["`[]?sqlite_sequence["`\]]?(?![\w$])/i.test(head)) return "sequence";
  if (/^INSERT\b/i.test(head)) return "insert";
  if (/^CREATE\s+(UNIQUE\s+)?INDEX\b/i.test(head)) return "index";
  if (/^CREATE\s+(TEMP\s+|TEMPORARY\s+)?(TRIGGER|VIEW)\b/i.test(head)) return "index";
  return "other";
}

/** 文を、取り込める順番に並べ直す。返り値は { ordered: 並べた文, counts: 分類ごとの件数 } */
export function reorderStatements(statements) {
  const groups = Object.fromEntries(CATEGORIES.map(({ key }) => [key, []]));
  for (const statement of statements) groups[classifyStatement(statement)].push(statement);
  const ordered = CATEGORIES.flatMap(({ key }) => groups[key]);
  const counts = Object.fromEntries(CATEGORIES.map(({ key }) => [key, groups[key].length]));
  return { ordered, counts };
}

/**
 * 書き出しの SQL から、並べ直した SQL を作る。
 * inputCount は入力の文の数。reorderedCount は並べ直した文の数(追加の PRAGMA は含まない)。
 */
export function buildReorderedSql(sql) {
  const statements = splitStatements(sql);
  const { ordered, counts } = reorderStatements(statements);
  return {
    sql: [FOREIGN_KEYS_OFF, ...ordered].join("\n") + "\n",
    inputCount: statements.length,
    reorderedCount: ordered.length,
    counts,
  };
}

function printCounts(result) {
  console.error(`入力の文: ${result.inputCount}`);
  for (const { key, label } of CATEGORIES) {
    console.error(`  ${label}: ${result.counts[key]}`);
  }
  console.error(`出力の文: ${result.reorderedCount + 1}(並べ直した ${result.reorderedCount} + 追加の PRAGMA 1)`);
}

function main(argv) {
  const [inPath, outPath] = argv;
  if (!inPath || !outPath || argv.length !== 2) {
    throw new Error("使い方: node infra/scripts/d1-reorder-export.mjs <入力.sql> <出力.sql>");
  }
  if (resolve(inPath) === resolve(outPath)) {
    throw new Error("出力先が入力と同じです。別のファイル名を指定してください。");
  }
  if (existsSync(outPath)) {
    throw new Error("出力先のファイルが既にあります。上書きしないので、別のファイル名を指定するか、既存のファイルを移動してください。");
  }

  const result = buildReorderedSql(readFileSync(inPath, "utf8"));
  printCounts(result);
  if (result.inputCount !== result.reorderedCount) {
    throw new Error("入力と出力の文の数が一致しません。出力ファイルは作っていません。");
  }
  // flag: "wx" は、同じ名前のファイルがあれば失敗する(上書きしない)
  writeFileSync(outPath, result.sql, { flag: "wx" });
  console.error(`出力しました: ${outPath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`エラー: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
}
