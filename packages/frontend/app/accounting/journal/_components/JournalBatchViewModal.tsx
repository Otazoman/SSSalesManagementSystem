"use client";

import { formatJstDate } from "shared/date/jst-date";
import { useMemo } from "react";
import useSWR from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { Modal } from "../../../_shared/ui/Modal";
import { JournalPairTable, type AccountNames } from "../../_components/JournalPairTable";
import type { JournalBatchDetail } from "../../journal-edit/_types";

const TYPE_LABEL: Record<string, string> = {
  ORIGINAL: "元の仕訳",
  REVERSAL: "反対仕訳",
  CORRECTION: "訂正仕訳",
};

function fetchBatchDetail(url: string): Promise<JournalBatchDetail> {
  return swrFetcher(url) as Promise<JournalBatchDetail>;
}

function fetchAccountNames(url: string): Promise<{ code: string; name: string }[]> {
  return swrFetcher(url) as Promise<{ code: string; name: string }[]>;
}

// 計上日の表示用(YYYY-MM-DD)。日付として読めない値は例外で画面を止めず、そのまま出す(空なら「-」)
// 計上日は日本時間の日付で出す(BUG-043)
export function formatEntryDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "-";
  return formatJstDate(date);
}

interface JournalBatchViewModalProps {
  batchId: string;
  onClose: () => void;
}

/** 転記済みの仕訳を、借方・貸方に分けて表示する(閲覧のみ。訂正は仕訳編集画面で行う) */
export function JournalBatchViewModal({
  batchId,
  onClose,
}: JournalBatchViewModalProps) {
  // 仕訳の内容(DOCUMENT の preset)。取得に失敗した時は error に出す
  const { data: detailData, error: detailError } = useSWR<JournalBatchDetail>(
    `/api/journal-batches/${batchId}`,
    fetchBatchDetail,
    DOCUMENT_SWR_OPTIONS,
  );
  const detail = detailData ?? null;
  const error = detailError
    ? detailError instanceof Error
      ? detailError.message
      : "仕訳の取得に失敗しました"
    : "";
  // 科目名が保存されていない古い仕訳の表示用(勘定科目コード→科目名)。マスタ(MASTER の preset)。取得に失敗した時は空
  const { data: accountData } = useSWR<{ code: string; name: string }[]>(
    "/api/accounts?status=active",
    fetchAccountNames,
    MASTER_SWR_OPTIONS,
  );
  const accountNames: AccountNames = useMemo(
    () => (accountData ? Object.fromEntries(accountData.map((a) => [a.code, a.name])) : {}),
    [accountData],
  );

  return (
    <Modal title="📒 仕訳の内容" size="3xl" onClose={onClose}>
      {error ? (
        <p className="text-xs text-red-700 font-bold py-6 text-center">{error}</p>
      ) : !detail ? (
        <p className="text-xs text-slate-700 py-6 text-center">読み込み中...</p>
      ) : (
        <div className="space-y-3">
          {detail.chain.length > 1 && (
            <p className="text-xs text-slate-700">
              この仕訳は訂正されています。元の仕訳・反対仕訳・訂正仕訳の順に表示します。
            </p>
          )}
          {detail.chain.map((b) => (
            <div
              key={b.id}
              className="border border-slate-200 rounded-lg overflow-hidden"
            >
              <div className="bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="flex flex-wrap items-center gap-2">
                  {detail.chain.length > 1 && (
                    <span className="font-bold text-slate-800">
                      {TYPE_LABEL[b.type] ?? b.type}
                    </span>
                  )}
                  <span className="text-slate-800">
                    計上日 {formatEntryDate(b.entryDate)}
                  </span>
                  <span className="text-slate-700">{b.description}</span>
                </span>
                <span className="font-mono text-slate-700">{b.id}</span>
              </div>
              <JournalPairTable pairs={b.pairs ?? []} accountNames={accountNames} />
              {b.memo && (
                <div className="px-3 py-1.5 text-[11px] text-slate-700 border-t border-slate-100">
                  メモ: {b.memo}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
