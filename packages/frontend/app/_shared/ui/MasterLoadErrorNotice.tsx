"use client";

import { Button } from "./Button";
import type { MasterLoadFailure } from "../hooks/use-master-load-errors";

interface MasterLoadErrorNoticeProps {
  /** 読み込みに失敗したマスタ(無ければ空配列・未指定でも何も表示しない) */
  failures?: MasterLoadFailure[];
}

/**
 * 選択肢に使うマスタの読み込みに失敗した時の通知(画面の上部に置く)。
 * 失敗が無い時は何も表示しない。「再読み込み」で失敗したマスタを読み直す。
 */
export function MasterLoadErrorNotice({ failures = [] }: MasterLoadErrorNoticeProps) {
  if (failures.length === 0) return null;

  const labels = failures.map((failure) => failure.label).join("、");
  const retryAll = () => {
    for (const failure of failures) {
      // 再読み込みの失敗は useSWR の error に反映されるので、ここでは握りつぶす
      void Promise.resolve(failure.retry()).catch(() => undefined);
    }
  };

  return (
    <div role="alert" className="p-3 bg-red-50 rounded border border-red-100 flex flex-wrap items-center gap-3">
      <p className="text-xs font-semibold text-red-700">
        次のマスタを読み込めませんでした: {labels}。選択肢が表示されない場合は「再読み込み」を押してください。
      </p>
      <Button variant="secondary" size="sm" onClick={retryAll}>
        再読み込み
      </Button>
    </div>
  );
}
