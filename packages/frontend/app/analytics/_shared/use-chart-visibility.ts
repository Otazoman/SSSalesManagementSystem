"use client";

// 分析の画面の「グラフを表示する」設定。ブラウザ(localStorage)に保存し、分析の画面どうしで共有する。
// 既定は表示する。localStorage が使えない時(プライベートモードなど)は、画面を開いている間だけメモリで保持する。
import { useSyncExternalStore } from "react";

export const CHART_VISIBILITY_STORAGE_KEY = "analytics.showChart";

const DEFAULT_SHOW_CHART = true;

let cached: boolean | null = null;
const listeners = new Set<() => void>();

function readStored(): boolean {
  try {
    const raw = window.localStorage.getItem(CHART_VISIBILITY_STORAGE_KEY);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // 読めない時は既定に任せる(下で既定を返す)
  }
  return DEFAULT_SHOW_CHART;
}

function getSnapshot(): boolean {
  // クライアントで初めて読む時だけ localStorage を見る(SSR では呼ばれない)
  if (cached === null) cached = readStored();
  return cached;
}

function getServerSnapshot(): boolean {
  return DEFAULT_SHOW_CHART;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function writeChartVisibility(next: boolean): void {
  cached = next;
  try {
    window.localStorage.setItem(CHART_VISIBILITY_STORAGE_KEY, next ? "true" : "false");
  } catch {
    // 保存できなくても、この画面を開いている間はメモリの値で表示を切り替える
  }
  listeners.forEach((listener) => listener());
}

/** グラフを表示するかどうか(分析の画面で共通)。保存は即時で、再集計は不要 */
export function useChartVisibility(): { showChart: boolean; setShowChart: (next: boolean) => void } {
  const showChart = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { showChart, setShowChart: writeChartVisibility };
}

/** テスト用: 読み込み済みの値を捨てて、次の読み取りで localStorage から読み直させる */
export function resetChartVisibilityForTest(): void {
  cached = null;
}
