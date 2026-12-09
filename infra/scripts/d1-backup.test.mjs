import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyRetention,
  buildPlan,
  checkLastSuccess,
  defaultConfigPath,
  formatStamp,
  listExpiredRunDirs,
  loadSettings,
  maskSecrets,
  parseConfigText,
  parseRunDirName,
  runBackup,
  runCommand,
} from "./d1-backup.mjs";

const SCRIPT = fileURLToPath(new URL("./d1-backup.mjs", import.meta.url));
const DAY_MS = 24 * 60 * 60 * 1000;
const IS_WINDOWS = process.platform === "win32";
const TOKEN = "TEST-TOKEN-AAAA1111";
const ACCOUNT = "TEST-ACCOUNT-BBBB2222";

const SILENT_LOGGER = { info() {}, warn() {}, error() {} };

/** テスト用の一時フォルダ。テストの最後に消す */
function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "d1-backup-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 設定ファイルを書く。Linux では 600 にする(権限の警告を出さないため) */
function writeConfig(dir, lines, mode = 0o600) {
  const path = join(dir, "env");
  writeFileSync(path, `${lines.join("\n")}\n`);
  if (!IS_WINDOWS) chmodSync(path, mode);
  return path;
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
}

test("設定ファイルは # の行と空行を無視し、値の中の = を残す。知らないキーは名前だけ返す", () => {
  const { values, unknown } = parseConfigText(
    ["# コメント", "", "BACKUP_ROOT=/data/a=b", 'RETENTION_DAYS="30"', "FOO_SECRET=xyz"].join("\n"),
  );
  assert.equal(values.BACKUP_ROOT, "/data/a=b");
  assert.equal(values.RETENTION_DAYS, "30");
  assert.deepEqual(unknown, ["FOO_SECRET"]);
});

test("既定の設定ファイルのパスは ~/.config/erp-backup/env", () => {
  assert.equal(defaultConfigPath("/home/someone"), join("/home/someone", ".config", "erp-backup", "env"));
});

test("staging の計画: D1 は 2 個、KV は --env staging、R2 は -staging 付きの 16 個。npx は使わない", () => {
  const runDir = join("/root", "staging", "20261213-0300");
  const steps = buildPlan({ env: "staging", runDir, stamp: "20261213-0300", skipR2: false });
  const d1 = steps.filter((s) => s.kind === "d1").map((s) => s.command.args[3]);
  assert.deepEqual(d1, ["my-erp-db-staging", "my-erp-shared-db-staging"]);

  const kv = steps.find((s) => s.kind === "kv");
  assert.ok(kv.command.args.includes("--env"));
  assert.equal(kv.command.args[kv.command.args.indexOf("--env") + 1], "staging");
  assert.ok(kv.command.args.includes("--remote"));
  assert.ok(kv.command.args.includes("--binding=COMPANY_SETTINGS"));

  const r2 = steps.filter((s) => s.kind === "r2").map((s) => s.bucket);
  assert.equal(r2.length, 16);
  assert.ok(r2.includes("system-staging"));
  assert.ok(r2.every((b) => b.endsWith("-staging")));

  const backendDir = fileURLToPath(new URL("../../packages/backend", import.meta.url));
  for (const step of steps.filter((s) => s.kind !== "r2")) {
    assert.equal(step.command.file, process.execPath, "wrangler は node で直接起動する");
    assert.equal(step.cwd, backendDir, "D1・KV は packages/backend で実行する");
  }
  assert.ok(steps.every((s) => s.command.file !== "npx" && !String(s.command.file).endsWith("npx.cmd")));
});

test("production の計画: D1 は 6 個、KV は --env なし、R2 は末尾に -staging を付けない", () => {
  const runDir = join("/root", "production", "20261213-0300");
  const steps = buildPlan({ env: "production", runDir, stamp: "20261213-0300", skipR2: false });
  const d1 = steps.filter((s) => s.kind === "d1").map((s) => s.command.args[3]);
  assert.deepEqual(d1, [
    "my-erp-db",
    "my-erp-log-db",
    "my-erp-otp-db",
    "my-erp-journal-db",
    "my-erp-deals-db",
    "my-erp-ui-db",
  ]);
  const kv = steps.find((s) => s.kind === "kv");
  assert.ok(!kv.command.args.includes("--env"));
  const r2 = steps.filter((s) => s.kind === "r2").map((s) => s.bucket);
  assert.equal(r2.length, 16);
  assert.ok(r2.includes("system"));
  assert.ok(!r2.some((b) => b.endsWith("-staging")));
});

test("SKIP_R2=true のとき、R2 のステップは省略になる", () => {
  const steps = buildPlan({ env: "staging", runDir: "/x/y", stamp: "20261213-0300", skipR2: true });
  assert.ok(steps.filter((s) => s.kind === "r2").every((s) => s.skip));
  assert.ok(steps.filter((s) => s.kind !== "r2").every((s) => !s.skip));
});

test("秘密の値は **** に置き換わる", () => {
  const masked = maskSecrets(`token=${TOKEN} account=${ACCOUNT} other=ok`, [TOKEN, ACCOUNT, ""]);
  assert.equal(masked, "token=**** account=**** other=ok");
});

test("--dry-run は計画を表示する。秘密の値は出さず、保存先を作らない(staging)", (t) => {
  const dir = tempDir(t);
  const root = join(dir, "backups");
  const config = writeConfig(dir, [
    `BACKUP_ROOT=${root}`,
    `CLOUDFLARE_API_TOKEN=${TOKEN}`,
    `CLOUDFLARE_ACCOUNT_ID=${ACCOUNT}`,
  ]);
  const result = runCli(["--env", "staging", "--dry-run", "--config", config]);
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout;
  assert.ok(!out.includes(TOKEN), "token を表示しない");
  assert.ok(!out.includes(ACCOUNT), "account id を表示しない");
  assert.ok(out.includes("CLOUDFLARE_API_TOKEN=****"));
  assert.ok(out.includes("my-erp-shared-db-staging"));
  assert.ok(out.includes("--env staging"));
  assert.ok(out.includes("r2:system-staging"));
  assert.ok(!out.includes("npx"));
  assert.equal(existsSync(root), false, "dry-run では保存先を作らない");
});

test("--dry-run(production)は本番の 6 個の D1 と 16 個の R2 を表示する", (t) => {
  const dir = tempDir(t);
  const config = writeConfig(dir, [`BACKUP_ROOT=${join(dir, "b")}`, `CLOUDFLARE_API_TOKEN=${TOKEN}`]);
  const result = runCli(["--env", "production", "--dry-run", "--config", config]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes("my-erp-ui-db"));
  assert.ok(result.stdout.includes("r2:my-erp-deals-attachments"));
  assert.ok(!result.stdout.includes("-staging"));
  assert.ok(!result.stdout.includes(TOKEN));
});

test("設定ファイルが無いときは終了コード 2", (t) => {
  const dir = tempDir(t);
  const result = runCli(["--env", "staging", "--dry-run", "--config", join(dir, "missing")]);
  assert.equal(result.status, 2);
  assert.ok(result.stderr.includes("設定ファイルが見つかりません"));
});

test("--env が無いときは終了コード 2", () => {
  const result = runCli(["--dry-run"]);
  assert.equal(result.status, 2);
});

test("--check: 成功記録が無いときは警告で終了コード 1", (t) => {
  const dir = tempDir(t);
  const root = join(dir, "backups");
  const config = writeConfig(dir, [`BACKUP_ROOT=${root}`]);
  const result = runCli(["--env", "staging", "--check", "--config", config]);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes("【警告】"));
  assert.ok(result.stderr.includes("成功記録がありません"));
});

test("--check: 8 日より古いと警告で終了コード 1、新しければ OK で 0", (t) => {
  const dir = tempDir(t);
  const root = join(dir, "backups");
  mkdirSync(join(root, "staging"), { recursive: true });
  const config = writeConfig(dir, [`BACKUP_ROOT=${root}`]);
  const lastSuccess = join(root, "staging", "last-success");

  writeFileSync(lastSuccess, `${new Date(Date.now() - 10 * DAY_MS).toISOString()}\n`);
  const stale = runCli(["--env", "staging", "--check", "--config", config]);
  assert.equal(stale.status, 1);
  assert.ok(stale.stderr.includes("経過しています"));

  writeFileSync(lastSuccess, `${new Date(Date.now() - 2 * DAY_MS).toISOString()}\n`);
  const fresh = runCli(["--env", "staging", "--check", "--config", config]);
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.ok(fresh.stdout.startsWith("OK:"));
});

test("checkLastSuccess: MAX_AGE_DAYS を超えたかどうかを判定し、読めない記録は警告にする", (t) => {
  const envRoot = tempDir(t);
  const now = new Date("2026-12-13T03:00:00Z");
  writeFileSync(join(envRoot, "last-success"), "not a date\n");
  assert.equal(checkLastSuccess({ envRoot, maxAgeDays: 8, now }).ok, false);

  writeFileSync(join(envRoot, "last-success"), `${new Date(now.getTime() - 8 * DAY_MS + 60_000).toISOString()}\n`);
  assert.equal(checkLastSuccess({ envRoot, maxAgeDays: 8, now }).ok, true);
});

test("保存期間の削除は、期限切れの「日時の形式」のフォルダだけを消す", (t) => {
  const baseDir = tempDir(t);
  const now = new Date(2026, 11, 13, 3, 0);
  for (const name of ["20200101-0000", "20261213-0300", "20991231-2359", "not-a-run", "20201340-0000", "2020010-0000"]) {
    mkdirSync(join(baseDir, name));
  }
  writeFileSync(join(baseDir, "20200101-0001"), "a file with a timestamp-like name");
  writeFileSync(join(baseDir, "last-success"), "2020-01-01T00:00:00.000Z\n");
  writeFileSync(join(baseDir, "backup.log"), "log\n");

  assert.deepEqual(listExpiredRunDirs({ baseDir, retentionDays: 90, now }), ["20200101-0000"]);
  const deleted = applyRetention({ baseDir, retentionDays: 90, now });
  assert.deepEqual(deleted, ["20200101-0000"]);

  assert.equal(existsSync(join(baseDir, "20200101-0000")), false);
  for (const keep of ["20261213-0300", "20991231-2359", "not-a-run", "20201340-0000", "2020010-0000", "20200101-0001", "last-success", "backup.log"]) {
    assert.equal(existsSync(join(baseDir, keep)), true, `${keep} は残る`);
  }
});

test("日時の形式: 存在しない日付は null、正しい形式は日時を返す", () => {
  assert.equal(parseRunDirName("20261340-0000"), null);
  assert.equal(parseRunDirName("20260230-0000"), null);
  assert.ok(parseRunDirName("20261213-0300") instanceof Date);
  assert.equal(formatStamp(new Date(2026, 11, 13, 3, 5)), "20261213-0305");
});

test("runBackup(成功): last-success を更新し、古い保存フォルダを削除し、summary に秘密の値を含めない", async (t) => {
  const dir = tempDir(t);
  const root = join(dir, "backups");
  const envRoot = join(root, "staging");
  mkdirSync(join(envRoot, "20200101-0000"), { recursive: true });
  const config = writeConfig(dir, [`BACKUP_ROOT=${root}`, `CLOUDFLARE_API_TOKEN=${TOKEN}`, `CLOUDFLARE_ACCOUNT_ID=${ACCOUNT}`]);
  const settings = loadSettings(config, { requireToken: true });

  const fakeStep = async (step, { runDir }) => {
    if (step.kind === "d1") writeFileSync(step.output, "-- sql\n");
    if (step.kind === "kv") writeFileSync(step.stdoutFile, '{"ok":true}');
    if (step.kind === "r2") mkdirSync(join(runDir, "r2", step.bucket), { recursive: true });
    return { ok: true, message: "", files: [] };
  };

  const result = await runBackup({ settings, env: "staging", now: new Date(2026, 11, 13, 3, 0), executeStep: fakeStep, logger: SILENT_LOGGER, platform: "linux" });
  assert.equal(result.ok, true);
  const last = readFileSync(join(envRoot, "last-success"), "utf8").trim();
  assert.ok(!Number.isNaN(Date.parse(last)));
  assert.equal(existsSync(join(envRoot, "20200101-0000")), false, "保存期間を過ぎたフォルダは消える");
  assert.equal(existsSync(result.runDir), true);

  const summary = readFileSync(join(result.runDir, "summary.json"), "utf8");
  assert.ok(summary.includes('"result": "success"'));
  assert.ok(!summary.includes(TOKEN));
  assert.ok(!summary.includes(ACCOUNT));
});

test("runBackup(失敗): 1 つでも失敗すると last-success を更新せず、保存期間の削除もしない", async (t) => {
  const dir = tempDir(t);
  const root = join(dir, "backups");
  const envRoot = join(root, "staging");
  mkdirSync(join(envRoot, "20200101-0000"), { recursive: true });
  writeFileSync(join(envRoot, "last-success"), "2026-12-01T00:00:00.000Z\n");
  const config = writeConfig(dir, [`BACKUP_ROOT=${root}`, `CLOUDFLARE_API_TOKEN=${TOKEN}`]);
  const settings = loadSettings(config, { requireToken: true });

  const failingStep = async (step) => {
    if (step.id === "d1:my-erp-db-staging") return { ok: false, message: `token ${TOKEN} rejected`, files: [] };
    return { ok: true, message: "", files: [] };
  };

  const result = await runBackup({ settings, env: "staging", now: new Date(2026, 11, 13, 3, 0), executeStep: failingStep, logger: SILENT_LOGGER, platform: "linux" });
  assert.equal(result.ok, false);
  assert.equal(readFileSync(join(envRoot, "last-success"), "utf8"), "2026-12-01T00:00:00.000Z\n");
  assert.equal(existsSync(join(envRoot, "20200101-0000")), true, "失敗時は削除しない");
  const summary = readFileSync(join(result.runDir, "summary.json"), "utf8");
  assert.ok(summary.includes('"result": "failed"'));
  assert.ok(!summary.includes(TOKEN), "失敗の理由に含まれる token も隠す");
});

test("runBackup: SKIP_R2=true の R2 は省略され、それ以外が成功すれば成功扱い", async (t) => {
  const dir = tempDir(t);
  const root = join(dir, "backups");
  const config = writeConfig(dir, [`BACKUP_ROOT=${root}`, `CLOUDFLARE_API_TOKEN=${TOKEN}`, "SKIP_R2=true"]);
  const settings = loadSettings(config, { requireToken: true });
  const executed = [];
  const fakeStep = async (step) => {
    executed.push(step.kind);
    if (step.kind === "d1") writeFileSync(step.output, "-- sql\n");
    if (step.kind === "kv") writeFileSync(step.stdoutFile, "{}");
    return { ok: true, message: "", files: [] };
  };
  const result = await runBackup({ settings, env: "staging", now: new Date(2026, 11, 13, 3, 0), executeStep: fakeStep, logger: SILENT_LOGGER, platform: "linux" });
  assert.equal(result.ok, true);
  assert.equal(executed.includes("r2"), false);
  assert.equal(existsSync(join(root, "staging", "last-success")), true);
});

test("設定ファイルの権限: Linux で他のユーザーが読める場合は警告する", { skip: IS_WINDOWS }, (t) => {
  const dir = tempDir(t);
  const config = writeConfig(dir, [`BACKUP_ROOT=${dir}`], 0o644);
  assert.ok(loadSettings(config).warnings.some((w) => w.includes("chmod 600")));
  writeConfig(dir, [`BACKUP_ROOT=${dir}`], 0o600);
  assert.equal(loadSettings(config).warnings.length, 0);
});

test("token が無いときの本番の読み込みはエラーになる(値は含めない)", (t) => {
  const dir = tempDir(t);
  const config = writeConfig(dir, [`BACKUP_ROOT=${dir}`]);
  assert.throws(() => loadSettings(config, { requireToken: true }), /CLOUDFLARE_API_TOKEN/);
});

test("runCommand: 終了コードを返し、存在しないコマンドは分かる文で返す(shell は使わない)", async () => {
  const exit3 = await runCommand(process.execPath, ["-e", "process.exit(3)"]);
  assert.equal(exit3.code, 3);
  const missing = await runCommand("d1-backup-no-such-binary-xyz", []);
  assert.equal(missing.code, null);
  assert.ok(missing.error.includes("見つかりません"));
});

test("runCommand: CLOUDFLARE_API_TOKEN は子プロセスの環境変数としてだけ渡る(表示しない値の確認)", async () => {
  const result = await runCommand(process.execPath, ["-e", "process.stdout.write(process.env.CLOUDFLARE_API_TOKEN || '')"], {
    env: { ...process.env, CLOUDFLARE_API_TOKEN: TOKEN },
  });
  assert.equal(result.code, 0);
  assert.equal(result.stdout.toString("utf8"), TOKEN);
});
