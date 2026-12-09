#!/usr/bin/env node
// 手元の PC で、D1・KV・R2 のバックアップを定期的に取る(docs/development/backup-restore.md の 3-2 の手順を自動化する)。
//
// 取るもの(runbook の 1 章と同じ):
//   - D1: 本番は 6 個、Staging は 2 個(書き出し・SQL)
//   - KV: COMPANY_SETTINGS の config キーだけ(JSON)
//   - R2: 16 バケット(rclone copy。SKIP_R2=true なら省略)
//
// 注意:
//   - D1 の書き出し(--remote)は、書き出し中そのデータベースへの問い合わせを止めます。業務時間外に実行してください。
//   - 秘密の値(CLOUDFLARE_API_TOKEN・CLOUDFLARE_ACCOUNT_ID)は設定ファイルにだけ書き、子プロセスの環境変数として渡します。
//     画面・ログ・summary には出しません(**** に置き換えます)。
//   - wrangler は npx を使わず、packages/backend/node_modules の wrangler を node で直接起動します(理由は下の「Windows での起動」)。
//
// 使い方(リポジトリのルートから):
//   node infra/scripts/d1-backup.mjs --env staging              # 取得する
//   node infra/scripts/d1-backup.mjs --env production           # 本番を取得する
//   node infra/scripts/d1-backup.mjs --env staging --dry-run    # 実行するコマンドを表示するだけ(何も実行・作成しない)
//   node infra/scripts/d1-backup.mjs --env staging --check      # 最後の成功が新しいかを確認する(OK は 0・警告は 1)
//   --config <file>: 設定ファイルを指定する
//     既定: Linux ~/.config/erp-backup/env / Windows %USERPROFILE%\.config\erp-backup\env
//
// 終了コード: 0 = 成功・OK、1 = 取得の失敗・--check の警告、2 = 使い方・設定ファイルの誤り
//
// Windows での起動:
//   npx は Windows では npx.cmd になります。Node.js は、shell:false で .cmd を起動すること
//   (CVE-2024-27980 の対策で EINVAL になる)と、shell:true で引数を連結すること(空白を含むパスが壊れる)を
//   避けるため、npx を使いません。代わりに process.execPath(node.exe)で
//   packages/backend/node_modules/wrangler/bin/wrangler.js を直接起動します。shell は使いません。
//   rclone は rclone.exe を PATH から起動します(shell は使いません)。
//
// 保存先(BACKUP_ROOT)の中の構成:
//   <BACKUP_ROOT>/<env>/<YYYYMMDD-HHMM>/{db,kv,r2,summary.json}
//   <BACKUP_ROOT>/<env>/last-success   最後に全部成功した日時(ISO 形式)
//   <BACKUP_ROOT>/<env>/backup.log     実行の記録(秘密の値は含まない)
import { spawn } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const DAY_MS = 24 * 60 * 60 * 1000;
const IS_WINDOWS = process.platform === "win32";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BACKEND_DIR = join(REPO_ROOT, "packages", "backend");
// npx wrangler と同じ、backend の依存関係の wrangler(npx を使わず node で直接起動する)
const WRANGLER_ENTRY = join(BACKEND_DIR, "node_modules", "wrangler", "bin", "wrangler.js");

// 環境ごとの違い(docs/development/backup-restore.md の 1 章・3-2 と同じ)
const ENVIRONMENTS = {
  production: {
    databases: ["my-erp-db", "my-erp-log-db", "my-erp-otp-db", "my-erp-journal-db", "my-erp-deals-db", "my-erp-ui-db"],
    bucketSuffix: "",
    kvArgs: [],
  },
  staging: {
    // my-erp-db-staging(DB)と my-erp-shared-db-staging(残りの 5 つのバインディング)
    databases: ["my-erp-db-staging", "my-erp-shared-db-staging"],
    bucketSuffix: "-staging",
    kvArgs: ["--env", "staging"],
  },
};

// R2 のバケット(本番の名前。Staging は末尾に -staging を付ける)
const R2_BUCKETS = [
  "system",
  "my-erp-quates-attachments",
  "my-erp-products-attachments",
  "my-erp-partners-attachments",
  "my-erp-warehouses-attachments",
  "my-erp-shipment-instructions-attachments",
  "my-erp-receipt-instructions-attachments",
  "my-erp-purchase-requisitions-attachments",
  "my-erp-purchase-orders-attachments",
  "my-erp-sales-orders-attachments",
  "my-erp-sales-invoices-attachments",
  "my-erp-billing-attachments",
  "my-erp-purchase-recognitions-attachments",
  "my-erp-acceptance-inspections-attachments",
  "my-erp-delivery-notes-attachments",
  "my-erp-deals-attachments",
];

const KV_CONFIG = { key: "config", binding: "COMPANY_SETTINGS" };
const DEFAULT_RETENTION_DAYS = 90;
const DEFAULT_MAX_AGE_DAYS = 8;
const LAST_SUCCESS_FILE = "last-success";
const LOG_FILE = "backup.log";
const SUMMARY_FILE = "summary.json";
const RUN_DIR_PATTERN = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/;
const SECRET_KEYS = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"];
const KNOWN_KEYS = ["BACKUP_ROOT", "RETENTION_DAYS", "MAX_AGE_DAYS", "SKIP_R2", ...SECRET_KEYS];
const USAGE = `使い方:
  node infra/scripts/d1-backup.mjs --env <staging|production> [--dry-run | --check] [--config <設定ファイル>]

  --env       必須。staging または production
  --dry-run   実行するコマンドを表示するだけにする(何も実行せず、何も作らない)
  --check     最後の成功の記録が新しいかを確認する(OK は 0、警告は 1)
  --config    設定ファイル(既定: Linux ~/.config/erp-backup/env、Windows %USERPROFILE%\\.config\\erp-backup\\env)`;

/** 設定ファイルの誤り(値は表示しない。キー名だけを表示する) */
export class SettingsError extends Error {}

/** 既定の設定ファイルのパス(Linux は ~/.config/erp-backup/env、Windows は %USERPROFILE%\.config\erp-backup\env) */
export function defaultConfigPath(home = homedir()) {
  return join(home, ".config", "erp-backup", "env");
}

/** 日時を YYYYMMDD-HHMM(ローカル時刻)にする */
export function formatStamp(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
}

/** 保存フォルダの名前(YYYYMMDD-HHMM)から日時を読む。形式が違う・存在しない日付は null */
export function parseRunDirName(name) {
  const match = RUN_DIR_PATTERN.exec(name);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day, hour, minute);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return date;
}

/** 秘密の値を **** に置き換える(表示・ログ・summary に出す前に通す) */
export function maskSecrets(text, secrets) {
  let out = String(text);
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("****");
  }
  return out;
}

/** 設定ファイルの中身を読む。KEY=VALUE 形式。# で始まる行と空行は無視する。知らないキーは名前だけ返す */
export function parseConfigText(text) {
  const values = {};
  const unknown = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const eq = line.indexOf("=");
    if (eq <= 0) {
      throw new SettingsError(`設定ファイルの ${index + 1} 行目が KEY=VALUE の形式ではありません`);
    }
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && /^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    if (!KNOWN_KEYS.includes(key)) {
      unknown.push(key);
      return;
    }
    values[key] = value;
  });
  return { values, unknown };
}

function parsePositiveInt(raw, key, fallback) {
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    throw new SettingsError(`${key} は 1 以上の整数で書いてください`);
  }
  return Number(raw);
}

function parseBool(raw, key, fallback) {
  if (raw === undefined || raw === "") return fallback;
  const lower = raw.toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  throw new SettingsError(`${key} は true か false で書いてください`);
}

/**
 * 設定ファイルを読んで検証する。秘密の値は戻り値の中にだけ入り、表示しない。
 * requireToken が true のとき、CLOUDFLARE_API_TOKEN が無ければエラーにする(本番の取得の前)。
 */
export function loadSettings(configPath, { requireToken = false } = {}) {
  if (!existsSync(configPath)) {
    throw new SettingsError(
      `設定ファイルが見つかりません: ${configPath}\n  docs/development/backup-restore.md の「自動で取る」の章を見て作ってください。`,
    );
  }
  const warnings = [];
  if (!IS_WINDOWS && (statSync(configPath).mode & 0o077) !== 0) {
    warnings.push(
      `設定ファイルが他のユーザーにも読める権限になっています。chmod 600 "${configPath}" を実行してください。`,
    );
  }
  const { values, unknown } = parseConfigText(readFileSync(configPath, "utf8"));
  if (unknown.length > 0) {
    warnings.push(`設定ファイルに知らないキーがあるため無視しました: ${unknown.join(", ")}`);
  }

  const backupRoot = values.BACKUP_ROOT;
  if (!backupRoot) throw new SettingsError("BACKUP_ROOT が設定ファイルにありません");
  if (!isAbsolute(backupRoot)) throw new SettingsError("BACKUP_ROOT は絶対パスで書いてください");

  const cloudflareApiToken = values.CLOUDFLARE_API_TOKEN || "";
  if (requireToken && !cloudflareApiToken) {
    throw new SettingsError("CLOUDFLARE_API_TOKEN が設定ファイルにありません");
  }

  return {
    configPath,
    backupRoot,
    retentionDays: parsePositiveInt(values.RETENTION_DAYS, "RETENTION_DAYS", DEFAULT_RETENTION_DAYS),
    maxAgeDays: parsePositiveInt(values.MAX_AGE_DAYS, "MAX_AGE_DAYS", DEFAULT_MAX_AGE_DAYS),
    skipR2: parseBool(values.SKIP_R2, "SKIP_R2", false),
    cloudflareApiToken,
    cloudflareAccountId: values.CLOUDFLARE_ACCOUNT_ID || "",
    warnings,
  };
}

/** wrangler を node で直接起動するコマンド(npx は使わない。理由はファイル冒頭の「Windows での起動」) */
function wranglerCommand(args) {
  return { file: process.execPath, args: [WRANGLER_ENTRY, ...args] };
}

/**
 * 実行するステップの一覧を作る(実行はしない)。
 * 各ステップ: { id, label, kind, cwd, command: { file, args }, skip, stdoutFile?, output? }
 */
export function buildPlan({ env, runDir, stamp, skipR2 }) {
  const config = ENVIRONMENTS[env];
  const steps = [];

  for (const db of config.databases) {
    const output = join(runDir, "db", `${db}_${stamp}.sql`);
    steps.push({
      id: `d1:${db}`,
      kind: "d1",
      label: `D1 ${db}`,
      cwd: BACKEND_DIR,
      command: wranglerCommand(["d1", "export", db, "--remote", "--compatibility=d1", `--output=${output}`]),
      output,
      skip: false,
    });
  }

  steps.push({
    id: `kv:${KV_CONFIG.key}`,
    kind: "kv",
    label: `KV ${KV_CONFIG.binding} の ${KV_CONFIG.key}`,
    cwd: BACKEND_DIR,
    command: wranglerCommand([
      "kv",
      "key",
      "get",
      KV_CONFIG.key,
      `--binding=${KV_CONFIG.binding}`,
      "--remote",
      ...config.kvArgs,
    ]),
    stdoutFile: join(runDir, "kv", `${KV_CONFIG.key}_${stamp}.json`),
    skip: false,
  });

  for (const base of R2_BUCKETS) {
    const bucket = `${base}${config.bucketSuffix}`;
    steps.push({
      id: `r2:${bucket}`,
      kind: "r2",
      label: `R2 ${bucket}`,
      cwd: undefined,
      command: { file: "rclone", args: ["copy", `r2:${bucket}`, join(runDir, "r2", bucket), "--transfers=4"] },
      bucket,
      skip: skipR2,
    });
  }
  return steps;
}

/** 表示用のコマンド文字列(node.exe は node と書く。空白を含む引数は引用符で囲む) */
function formatCommand(command) {
  const file = command.file === process.execPath ? "node" : command.file;
  return [file, ...command.args]
    .map((part) => (/\s/.test(part) ? `"${part}"` : part))
    .join(" ");
}

/** 子プロセスに渡す環境変数。親の環境から Cloudflare の値を消してから、設定ファイルの値だけを入れる */
function buildChildEnv(settings) {
  const childEnv = { ...process.env };
  delete childEnv.CLOUDFLARE_API_TOKEN;
  delete childEnv.CLOUDFLARE_ACCOUNT_ID;
  childEnv.CLOUDFLARE_API_TOKEN = settings.cloudflareApiToken;
  if (settings.cloudflareAccountId) childEnv.CLOUDFLARE_ACCOUNT_ID = settings.cloudflareAccountId;
  return childEnv;
}

/** 子プロセスを shell なしで起動し、終了まで待つ。stdin は閉じる(入力待ちで止まらないように) */
export function runCommand(file, args, { cwd, env } = {}) {
  return new Promise((resolvePromise) => {
    const stdoutChunks = [];
    let stderrTail = "";
    let child;
    try {
      child = spawn(file, args, { cwd, env, shell: false, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch (error) {
      resolvePromise({ code: null, error: error.message, stdout: Buffer.alloc(0), stderr: "" });
      return;
    }
    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4000);
    });
    child.on("error", (error) => {
      const message = error.code === "ENOENT" ? `${file} が見つかりません(PATH を確認してください)` : error.message;
      resolvePromise({ code: null, error: message, stdout: Buffer.alloc(0), stderr: stderrTail });
    });
    child.on("close", (code) => {
      resolvePromise({ code, stdout: Buffer.concat(stdoutChunks), stderr: stderrTail });
    });
  });
}

/** 標準エラーの末尾を、表示できる短さにする(ANSI の色の記号を消す) */
function tailOf(text) {
  return text.replace(/\x1b\[[0-9;]*m/g, "").trim().slice(-300);
}

/** ディレクトリの中のファイル数と合計バイト数(シンボリックリンクは数えない) */
function dirStats(dir) {
  let count = 0;
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      const sub = dirStats(path);
      count += sub.count;
      bytes += sub.bytes;
    } else if (entry.isFile()) {
      count += 1;
      bytes += statSync(path).size;
    }
  }
  return { count, bytes };
}

/** 1 ステップを実際に実行する。戻り値: { ok, message, files } */
async function defaultExecuteStep(step, { childEnv, runDir }) {
  const rel = (path) => relative(runDir, path).split("\\").join("/");

  if (step.kind !== "r2" && !existsSync(WRANGLER_ENTRY)) {
    return {
      ok: false,
      message: `wrangler が見つかりません(${WRANGLER_ENTRY})。リポジトリのルートで npm ci を 1 回実行してください`,
      files: [],
    };
  }

  const result = await runCommand(step.command.file, step.command.args, { cwd: step.cwd, env: childEnv });
  if (result.error) return { ok: false, message: result.error, files: [] };
  if (result.code !== 0) {
    return { ok: false, message: `終了コード ${result.code}: ${tailOf(result.stderr)}`, files: [] };
  }

  if (step.kind === "d1") {
    const size = statSync(step.output).size;
    if (size === 0) return { ok: false, message: "書き出したファイルが空です", files: [] };
    return { ok: true, message: "", files: [{ path: rel(step.output), bytes: size }] };
  }

  if (step.kind === "kv") {
    // 値の中身は表示しない。JSON として読めるかだけ確かめる
    try {
      JSON.parse(result.stdout.toString("utf8"));
    } catch {
      return { ok: false, message: "KV の値が JSON として読めません(値は表示しません)", files: [] };
    }
    writeFileSync(step.stdoutFile, result.stdout, { mode: 0o600 });
    return { ok: true, message: "", files: [{ path: rel(step.stdoutFile), bytes: result.stdout.length }] };
  }

  // r2
  const target = join(runDir, "r2", step.bucket);
  const stats = dirStats(target);
  return {
    ok: true,
    message: "",
    files: [{ path: rel(target), bytes: stats.bytes, count: stats.count }],
  };
}

/** 保存期間を過ぎた保存フォルダの名前を返す(消さない)。YYYYMMDD-HHMM の形式のフォルダだけが対象 */
export function listExpiredRunDirs({ baseDir, retentionDays, now = new Date() }) {
  if (!existsSync(baseDir)) return [];
  const cutoff = now.getTime() - retentionDays * DAY_MS;
  return readdirSync(baseDir).filter((name) => {
    const when = parseRunDirName(name);
    if (!when || when.getTime() >= cutoff) return false;
    const stat = lstatSync(join(baseDir, name));
    return stat.isDirectory() && !stat.isSymbolicLink();
  });
}

/** 保存期間を過ぎたフォルダを消す。消したフォルダの名前を返す */
export function applyRetention({ baseDir, retentionDays, now = new Date() }) {
  const expired = listExpiredRunDirs({ baseDir, retentionDays, now });
  for (const name of expired) {
    rmSync(join(baseDir, name), { recursive: true, force: false });
  }
  return expired;
}

/** 最後の成功の記録を確認する。戻り値: { ok, message } */
export function checkLastSuccess({ envRoot, maxAgeDays, now = new Date() }) {
  const file = join(envRoot, LAST_SUCCESS_FILE);
  if (!existsSync(file)) {
    return {
      ok: false,
      message: `取得の成功記録がありません(${file})。まだ一度も成功していないか、保存先が違います。`,
    };
  }
  const text = readFileSync(file, "utf8").trim();
  const time = Date.parse(text);
  if (Number.isNaN(time)) {
    return { ok: false, message: `成功記録の日時を読めません(${file})。` };
  }
  const ageDays = (now.getTime() - time) / DAY_MS;
  if (ageDays > maxAgeDays) {
    return {
      ok: false,
      message: `最後の成功から ${Math.floor(ageDays)} 日経過しています(上限 ${maxAgeDays} 日)。定期実行が止まっていないか確認し、手動で取得してください。`,
    };
  }
  return { ok: true, message: `OK: 最後の成功は ${text}(${ageDays.toFixed(1)} 日前)` };
}

/** 作業フォルダを作る。Linux では 0700 にする(Windows は権限を設定しない。フォルダの ACL は利用者が設定する) */
function ensurePrivateDir(dir, recursive) {
  mkdirSync(dir, { recursive, mode: 0o700 });
  if (!IS_WINDOWS) chmodSync(dir, 0o700);
}

function writeLastSuccess(envRoot, iso) {
  const target = join(envRoot, LAST_SUCCESS_FILE);
  const temp = `${target}.tmp`;
  writeFileSync(temp, `${iso}\n`, { mode: 0o600 });
  renameSync(temp, target);
}

/**
 * 1 回分のバックアップを取る。全ステップが成功したときだけ last-success を更新し、保存期間の削除を行う。
 * executeStep と logger は、テストで差し替えられるようにしている。
 */
export async function runBackup({
  settings,
  env,
  now = new Date(),
  executeStep = defaultExecuteStep,
  logger,
  platform = process.platform,
}) {
  const stamp = formatStamp(now);
  const envRoot = join(settings.backupRoot, env);
  const runDir = join(envRoot, stamp);
  if (existsSync(runDir)) {
    throw new Error(`同じ時刻の保存フォルダが既にあります。1 分待ってから実行してください: ${runDir}`);
  }

  ensurePrivateDir(envRoot, true);
  ensurePrivateDir(runDir, false);
  for (const sub of ["db", "kv", "r2"]) ensurePrivateDir(join(runDir, sub), false);
  if (platform === "win32") {
    logger.warn("Windows では保存フォルダの権限を設定していません。フォルダの ACL は利用者が設定してください。");
  }

  const secrets = [settings.cloudflareApiToken, settings.cloudflareAccountId];
  const startedAt = new Date().toISOString();
  const ctx = { childEnv: buildChildEnv(settings), runDir };
  const results = [];
  logger.info(`取得を開始します(${env}・${stamp})`);

  for (const step of buildPlan({ env, runDir, stamp, skipR2: settings.skipR2 })) {
    if (step.skip) {
      results.push({ id: step.id, status: "skipped", message: "SKIP_R2=true のため省略", files: [] });
      continue;
    }
    logger.info(`開始: ${step.label}`);
    let outcome;
    try {
      outcome = await executeStep(step, ctx);
    } catch (error) {
      outcome = { ok: false, message: error.message, files: [] };
    }
    const message = maskSecrets(outcome.message || "", secrets);
    results.push({
      id: step.id,
      status: outcome.ok ? "ok" : "failed",
      message,
      files: outcome.files || [],
    });
    if (outcome.ok) {
      logger.info(`完了: ${step.label}`);
    } else {
      logger.error(`失敗: ${step.label}${message ? ` - ${message}` : ""}`);
    }
  }

  const ok = results.every((result) => result.status !== "failed");
  const summary = {
    env,
    startedAt,
    finishedAt: new Date().toISOString(),
    result: ok ? "success" : "failed",
    steps: results,
  };
  writeFileSync(join(runDir, SUMMARY_FILE), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });

  if (!ok) {
    logger.error(`取得に失敗しました。最後の成功の記録(last-success)は更新していません。内容: ${runDir}`);
    return { ok: false, runDir };
  }

  writeLastSuccess(envRoot, new Date().toISOString());
  try {
    const deleted = applyRetention({ baseDir: envRoot, retentionDays: settings.retentionDays, now: new Date() });
    if (deleted.length > 0) {
      logger.info(`保存期間(${settings.retentionDays} 日)を過ぎたフォルダを削除しました: ${deleted.join(", ")}`);
    }
  } catch (error) {
    logger.warn(`保存期間の確認でエラーが出ました(バックアップは成功しています): ${maskSecrets(error.message, secrets)}`);
  }
  logger.info(`成功: ${runDir}`);
  return { ok: true, runDir };
}

/** 画面とログに出す。backup.log には秘密の値を含めない。--check と --dry-run では使わない */
export function createLogger({ file, secrets }) {
  const write = (level, message) => {
    const text = `${new Date().toISOString()} [${level}] ${maskSecrets(message, secrets)}`;
    if (level === "INFO") console.log(text);
    else console.error(text);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    appendFileSync(file, `${text}\n`, { mode: 0o600 });
  };
  return {
    info: (message) => write("INFO", message),
    warn: (message) => write("WARN", message),
    error: (message) => write("ERROR", message),
  };
}

/** --dry-run の表示。何も実行せず、何も作らない(保存フォルダの削除予定は読むだけ) */
function printDryRun(settings, env, now) {
  const secrets = [settings.cloudflareApiToken, settings.cloudflareAccountId];
  const stamp = formatStamp(now);
  const envRoot = join(settings.backupRoot, env);
  const runDir = join(envRoot, stamp);
  const lines = [];
  lines.push(`== d1-backup(${env})dry-run: 何も実行・作成しません ==`);
  lines.push(`設定ファイル: ${settings.configPath}`);
  lines.push(`保存先: ${runDir}`);
  lines.push(`作業フォルダ: ${BACKEND_DIR}(D1・KV の実行場所)`);
  lines.push(
    `環境変数(値は表示しません): CLOUDFLARE_API_TOKEN=${settings.cloudflareApiToken ? "****" : "(未設定)"}, CLOUDFLARE_ACCOUNT_ID=${settings.cloudflareAccountId ? "****" : "(未設定)"}`,
  );
  if (!settings.cloudflareApiToken) {
    lines.push("注意: CLOUDFLARE_API_TOKEN が未設定です。本番の取得では、ここで止まります。");
  }
  if (!existsSync(WRANGLER_ENTRY)) {
    lines.push(`注意: wrangler が見つかりません(${WRANGLER_ENTRY})。npm ci が必要です。`);
  }
  lines.push("");
  buildPlan({ env, runDir, stamp, skipR2: settings.skipR2 }).forEach((step, index) => {
    const no = String(index + 1).padStart(2, " ");
    if (step.skip) {
      lines.push(`[${no}] ${step.label}: 省略(SKIP_R2=true)`);
    } else {
      lines.push(`[${no}] ${step.label}: ${formatCommand(step.command)}`);
    }
  });
  lines.push("");
  lines.push(`成功したら更新: ${join(envRoot, LAST_SUCCESS_FILE)}`);
  const expired = listExpiredRunDirs({ baseDir: envRoot, retentionDays: settings.retentionDays, now });
  lines.push(
    `保存期間(${settings.retentionDays} 日)を過ぎたフォルダ(削除予定): ${expired.length > 0 ? expired.join(", ") : "なし"}`,
  );
  console.log(maskSecrets(lines.join("\n"), secrets));
}

export async function main(argv) {
  let options;
  try {
    ({ values: options } = parseArgs({
      args: argv,
      options: {
        env: { type: "string" },
        config: { type: "string" },
        "dry-run": { type: "boolean" },
        check: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
    }));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  if (!options.env || !Object.hasOwn(ENVIRONMENTS, options.env)) {
    console.error(`--env は staging か production を指定してください\n${USAGE}`);
    return 2;
  }
  if (options.check && options["dry-run"]) {
    console.error("--check と --dry-run は同時に指定できません");
    return 2;
  }

  const env = options.env;
  const checkOnly = Boolean(options.check);
  const dryRun = Boolean(options["dry-run"]);
  const configPath = options.config ? resolve(options.config) : defaultConfigPath();

  let settings;
  try {
    settings = loadSettings(configPath, { requireToken: !checkOnly && !dryRun });
  } catch (error) {
    if (error instanceof SettingsError) {
      console.error(`設定の読み込みに失敗しました: ${error.message}`);
      return 2;
    }
    throw error;
  }
  const secrets = [settings.cloudflareApiToken, settings.cloudflareAccountId];
  for (const warning of settings.warnings) {
    console.warn(`警告: ${maskSecrets(warning, secrets)}`);
  }

  const envRoot = join(settings.backupRoot, env);
  if (checkOnly) {
    const result = checkLastSuccess({ envRoot, maxAgeDays: settings.maxAgeDays, now: new Date() });
    if (result.ok) {
      console.log(result.message);
      return 0;
    }
    console.warn(`【警告】${result.message}`);
    return 1;
  }

  if (dryRun) {
    printDryRun(settings, env, new Date());
    return 0;
  }

  const logger = createLogger({ file: join(envRoot, LOG_FILE), secrets });
  try {
    const result = await runBackup({ settings, env, logger });
    return result.ok ? 0 : 1;
  } catch (error) {
    logger.error(`中断しました: ${maskSecrets(error.message, secrets)}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
