"use client";

// マスタの行を id で読む(by-ids)の共通の口(PERF-13)。
// 同じ tick(同じ処理の中)で頼まれた id は、1回の by-ids にまとめる(件数の上限ごとに分ける)。
// 読んだ行は、読み込み先(baseUrl)ごとに、id 単位でキャッシュする(マスタの決まり: 5分)。
// キャッシュは画面をまたいで共有し、同じ id は読み直さない。見つからない id は null としてキャッシュする。
// 行を照らし合わせる key は getKey(省略時は row.id)。ユーザーは従業員番号(employeeNumber)で読むため、呼び出し側が渡す。
// 同じ読み込み先(baseUrl)では同じ getKey を渡すこと(キャッシュは baseUrl と id で持つ)。
import { apiFetch } from "./use-api-fetch";

/** by-ids で一度に読む件数の上限(backend の上限と同じ) */
export const MASTER_ROW_BATCH_MAX = 200;
/** 読んだ行を使い回す時間(マスタの決まり: MASTER_SWR_OPTIONS と同じ5分) */
export const MASTER_ROW_CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  row: unknown;
  at: number;
}
interface Waiter {
  resolve: (row: unknown) => void;
  reject: (err: unknown) => void;
}
/** 行の key(by-ids の応答の行を、読んだ id と照らし合わせる値)を返す関数 */
export type MasterRowKey<Row> = (row: Row) => string;
interface PendingGroup {
  getKey: MasterRowKey<unknown>;
  ids: Map<string, Waiter[]>;
}

/** 省略時の key: 行の id */
export function defaultMasterRowKey<Row>(row: Row): string {
  return (row as { id: string }).id;
}

/** baseUrl → id → 読んだ行(null は見つからなかった) */
const cache = new Map<string, Map<string, CacheEntry>>();
/** baseUrl → 待っている呼び出し(次の tick でまとめて読む。id → 待ち) */
const waiting = new Map<string, PendingGroup>();

/** id の一覧を、件数の上限ごとに分ける(空なら空の配列) */
export function chunkMasterIds(ids: readonly string[], size: number = MASTER_ROW_BATCH_MAX): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}

function readCache(baseUrl: string, id: string): { row: unknown } | undefined {
  const byId = cache.get(baseUrl);
  const entry = byId?.get(id);
  if (!byId || !entry) return undefined;
  if (Date.now() - entry.at > MASTER_ROW_CACHE_TTL_MS) {
    byId.delete(id);
    return undefined;
  }
  return { row: entry.row };
}

async function flush(baseUrl: string): Promise<void> {
  const group = waiting.get(baseUrl);
  waiting.delete(baseUrl);
  if (!group || group.ids.size === 0) return;
  const { getKey, ids: pending } = group;

  const ids = [...pending.keys()];
  await Promise.all(
    chunkMasterIds(ids).map(async (chunk) => {
      let rows: unknown[] = [];
      try {
        const body = await apiFetch<unknown>(`${baseUrl}?ids=${chunk.map(encodeURIComponent).join(",")}`);
        rows = Array.isArray(body) ? body : [];
      } catch (err) {
        // 失敗した id は、待っている呼び出しにだけ伝える(キャッシュしないので、次に頼めば読み直す)
        for (const id of chunk) for (const waiter of pending.get(id) ?? []) waiter.reject(err);
        return;
      }
      const byResponseId = new Map(rows.map((row) => [getKey(row), row] as const));
      let byId = cache.get(baseUrl);
      if (!byId) {
        byId = new Map();
        cache.set(baseUrl, byId);
      }
      const now = Date.now();
      for (const id of chunk) {
        const row = byResponseId.get(id) ?? null;
        byId.set(id, { row, at: now });
        for (const waiter of pending.get(id) ?? []) waiter.resolve(row);
      }
    }),
  );
}

/**
 * 1件の行を読む。キャッシュにあれば読まずに返す。無ければ、同じ tick の他の id と一緒に by-ids で読む。
 * 見つからない時は null。
 */
export function requestMasterRowById<Row>(baseUrl: string, id: string, getKey: MasterRowKey<Row> = defaultMasterRowKey): Promise<Row | null> {
  const hit = readCache(baseUrl, id);
  if (hit) return Promise.resolve(hit.row as Row | null);

  return new Promise<Row | null>((resolve, reject) => {
    let group = waiting.get(baseUrl);
    if (!group) {
      group = { getKey: getKey as MasterRowKey<unknown>, ids: new Map() };
      waiting.set(baseUrl, group);
      // 同じ tick で頼まれた分を、次の tick で1回にまとめる
      setTimeout(() => void flush(baseUrl), 0);
    }
    const list = group.ids.get(id) ?? [];
    list.push({ resolve: (row) => resolve(row as Row | null), reject });
    group.ids.set(id, list);
  });
}

/**
 * 複数の行を読む。キャッシュにある id は読まず、無い id だけを by-ids で読む。見つかった行だけを返す。
 */
export async function requestMasterRowsByIds<Row>(
  baseUrl: string,
  ids: readonly string[],
  getKey: MasterRowKey<Row> = defaultMasterRowKey,
): Promise<Row[]> {
  const rows: (Row | null)[] = await Promise.all(ids.map((id) => requestMasterRowById<Row>(baseUrl, id, getKey)));
  return rows.filter((row): row is Row => row !== null);
}

/** テスト用: キャッシュと待ちの一覧を空にする(テストの間で読み込みを持ち越さないため) */
export function resetMasterRowBatchForTests(): void {
  cache.clear();
  waiting.clear();
}
