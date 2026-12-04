import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReorderedSql, classifyStatement, reorderStatements, splitStatements } from "./d1-reorder-export.mjs";

const SCRIPT = fileURLToPath(new URL("./d1-reorder-export.mjs", import.meta.url));

/** 並べ直した後の文の一覧(先頭の PRAGMA foreign_keys = OFF; は除く) */
function reorderedOf(sql) {
  const { sql: out } = buildReorderedSql(sql);
  return splitStatements(out).slice(1);
}

test("文字列の中の ; と改行では分けない。'' は1文字の ' として扱う", () => {
  const sql = "INSERT INTO t VALUES('a;b\nc', 'it''s; ok');\nINSERT INTO t VALUES(2);";
  const statements = splitStatements(sql);
  assert.equal(statements.length, 2);
  assert.equal(statements[0], "INSERT INTO t VALUES('a;b\nc', 'it''s; ok');");
});

test("二重引用符・バッククォート・角かっこの識別子の中の ; では分けない", () => {
  const sql = [
    'CREATE TABLE "x;y" (id INTEGER);',
    'CREATE TABLE "q"";r" (id INTEGER);',
    "CREATE TABLE `a;b` (id INTEGER);",
    "CREATE TABLE [c;d] (id INTEGER);",
  ].join("\n");
  const statements = splitStatements(sql);
  assert.equal(statements.length, 4);
  assert.equal(statements[0], 'CREATE TABLE "x;y" (id INTEGER);');
  assert.equal(statements[1], 'CREATE TABLE "q"";r" (id INTEGER);');
});

test("コメントの中の ; と ' では分けず、コメントの後の文は正しく分かれる", () => {
  const sql = [
    "-- 1行のコメント; it's not a string",
    "INSERT INTO t VALUES(1);",
    "/* ブロック; ' のコメント */ INSERT INTO t VALUES(2);",
    "INSERT INTO t VALUES(3);",
  ].join("\n");
  const statements = splitStatements(sql);
  assert.equal(statements.length, 3);
  assert.equal(statements[0], "-- 1行のコメント; it's not a string\nINSERT INTO t VALUES(1);");
  assert.equal(statements[1], "/* ブロック; ' のコメント */ INSERT INTO t VALUES(2);");
});

test("コメントだけの部分は文として数えない", () => {
  assert.deepEqual(splitStatements("INSERT INTO t VALUES(1);\n-- 末尾のコメント\n"), ["INSERT INTO t VALUES(1);"]);
});

test("親テーブルの CREATE TABLE は、子テーブルの INSERT より前に並ぶ", () => {
  const sql = [
    "CREATE TABLE child (id INTEGER, parent_id INTEGER REFERENCES parent(id));",
    "INSERT INTO child VALUES(1, 1);",
    "CREATE TABLE parent (id INTEGER PRIMARY KEY);",
    "INSERT INTO parent VALUES(1);",
  ].join("\n");
  const statements = reorderedOf(sql);
  assert.deepEqual(statements, [
    "CREATE TABLE child (id INTEGER, parent_id INTEGER REFERENCES parent(id));",
    "CREATE TABLE parent (id INTEGER PRIMARY KEY);",
    "INSERT INTO child VALUES(1, 1);",
    "INSERT INTO parent VALUES(1);",
  ]);
});

test("sqlite_sequence の DELETE と INSERT は、他の INSERT の後で対のまま並ぶ", () => {
  const sql = [
    "DELETE FROM sqlite_sequence;",
    "INSERT INTO sqlite_sequence VALUES('a', 5);",
    "INSERT INTO a VALUES(1);",
    "INSERT INTO b VALUES(2);",
  ].join("\n");
  const statements = reorderedOf(sql);
  assert.deepEqual(statements, [
    "INSERT INTO a VALUES(1);",
    "INSERT INTO b VALUES(2);",
    "DELETE FROM sqlite_sequence;",
    "INSERT INTO sqlite_sequence VALUES('a', 5);",
  ]);
});

test("INDEX・TRIGGER・VIEW は INSERT の後に並び、そのほかの文はその後に元の順番で並ぶ", () => {
  const sql = [
    "ANALYZE;",
    "CREATE VIEW v AS SELECT 1;",
    "CREATE INDEX i1 ON a(x);",
    "INSERT INTO a VALUES(1);",
    "CREATE UNIQUE INDEX u1 ON a(y);",
    "CREATE TABLE a (x INTEGER, y INTEGER);",
  ].join("\n");
  const statements = reorderedOf(sql);
  assert.deepEqual(statements, [
    "CREATE TABLE a (x INTEGER, y INTEGER);",
    "INSERT INTO a VALUES(1);",
    "CREATE VIEW v AS SELECT 1;",
    "CREATE INDEX i1 ON a(x);",
    "CREATE UNIQUE INDEX u1 ON a(y);",
    "ANALYZE;",
  ]);
});

test("トリガーの本体の中の ; では分けず、END; で1つの文になる", () => {
  const trigger = [
    "CREATE TRIGGER trg AFTER INSERT ON t BEGIN",
    "  UPDATE u SET n = n + 1;",
    "  INSERT INTO log VALUES('x;y');",
    "  UPDATE u SET c = CASE WHEN n > 1 THEN 'a' ELSE 'b' END;",
    "END;",
  ].join("\n");
  const sql = trigger + "\nINSERT INTO t VALUES(1);";
  const statements = splitStatements(sql);
  assert.equal(statements.length, 2);
  assert.equal(statements[0], trigger);
  assert.equal(classifyStatement(statements[0]), "index");
});

test("PRAGMA foreign_keys = OFF; が先頭に来て、書き出しの PRAGMA はその後に並ぶ", () => {
  const sql = [
    "CREATE TABLE a (id INTEGER);",
    "PRAGMA defer_foreign_keys=TRUE;",
    "INSERT INTO a VALUES(1);",
  ].join("\n");
  const { sql: out } = buildReorderedSql(sql);
  const lines = splitStatements(out);
  assert.equal(lines[0], "PRAGMA foreign_keys = OFF;");
  assert.equal(lines[1], "PRAGMA defer_foreign_keys=TRUE;");
  assert.equal(lines[2], "CREATE TABLE a (id INTEGER);");
  assert.equal(lines[3], "INSERT INTO a VALUES(1);");
});

test("件数は分類ごとに数えられ、入力の文の数と並べた文の数が一致する", () => {
  const sql = [
    "PRAGMA defer_foreign_keys=TRUE;",
    "CREATE TABLE a (id INTEGER);",
    "CREATE TABLE b (id INTEGER);",
    "INSERT INTO b VALUES(1);",
    "DELETE FROM sqlite_sequence;",
    "INSERT INTO sqlite_sequence VALUES('b', 1);",
    "CREATE INDEX ib ON b(id);",
    "ANALYZE;",
  ].join("\n");
  const result = buildReorderedSql(sql);
  assert.equal(result.inputCount, 8);
  assert.equal(result.reorderedCount, 8);
  assert.deepEqual(result.counts, {
    pragma: 1,
    createTable: 2,
    insert: 1,
    sequence: 2,
    index: 1,
    other: 1,
  });
});

test("reorderStatements は入力の文をすべて含む", () => {
  const statements = ["INSERT INTO a VALUES(1);", "CREATE TABLE a (id INTEGER);"];
  const { ordered, counts } = reorderStatements(statements);
  assert.deepEqual(ordered, ["CREATE TABLE a (id INTEGER);", "INSERT INTO a VALUES(1);"]);
  assert.equal(counts.createTable, 1);
  assert.equal(counts.insert, 1);
});

test("CLI は既存の出力ファイルを上書きせず、入力と同じ出力先も断る", () => {
  const dir = mkdtempSync(join(tmpdir(), "d1-reorder-test-"));
  try {
    const input = join(dir, "in.sql");
    const output = join(dir, "out.sql");
    const original = "-- 既存の内容\n";
    writeFileSync(input, "CREATE TABLE a (id INTEGER);\nINSERT INTO a VALUES(1);\n");
    writeFileSync(output, original);

    const refused = spawnSync(process.execPath, [SCRIPT, input, output], { encoding: "utf8" });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /既にあります/);
    assert.equal(readFileSync(output, "utf8"), original, "既存の出力ファイルは変わらない");

    const same = spawnSync(process.execPath, [SCRIPT, input, input], { encoding: "utf8" });
    assert.notEqual(same.status, 0);
    assert.match(same.stderr, /入力と同じ/);
    assert.equal(readFileSync(input, "utf8").startsWith("CREATE TABLE"), true, "入力は変わらない");

    // 出力先が無ければ作られ、標準エラーには件数だけが出る(文の中身は出ない)
    const fresh = join(dir, "fresh.sql");
    const ok = spawnSync(process.execPath, [SCRIPT, input, fresh], { encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(existsSync(fresh), true);
    assert.match(ok.stderr, /入力の文: 2/);
    assert.doesNotMatch(ok.stderr, /CREATE TABLE a/);
    assert.equal(readFileSync(fresh, "utf8").split("\n")[0], "PRAGMA foreign_keys = OFF;");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
