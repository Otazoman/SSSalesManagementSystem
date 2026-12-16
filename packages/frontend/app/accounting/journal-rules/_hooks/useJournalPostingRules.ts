"use client";

import { useCallback, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { AccountLookup, JournalEventType, JournalPostingPattern, JournalPostingRuleRecord, TaxCategoryLookup } from "../_types";

const RULES_KEY = "/api/journal-posting-rules";
const ACCOUNTS_KEY = "/api/accounts?status=active";
const TAX_CATEGORIES_KEY = "/api/tax-categories";

// 編集画面: 開くたびに最新を読む(キャッシュを表示に使わず、読み直しの応答で初期化する)。
// 画面で変えた仕訳ルールを保存する時に、古い値で上書きしないようにする(swr-presets.ts の注意を参照)。
const RULES_FRESH_OPTIONS = {
  dedupingInterval: 0,
  revalidateOnMount: true,
};

const EVENT_TYPES: JournalEventType[] = [
  "PREPAYMENT",
  "PURCHASE",
  "ADVANCE_RECEIPT",
  "SALES",
  "RECEIPT",
  "DISBURSEMENT",
  "TEMPORARY_RECEIPT",
  "TEMPORARY_RECEIPT_CLEARING",
  "TEMPORARY_PAYMENT",
  "TEMPORARY_PAYMENT_CLEARING",
  "RECEIPT_ADJUSTMENT",
  "REFUND_TO_CUSTOMER",
  "DISBURSEMENT_ADJUSTMENT",
  "REFUND_FROM_SUPPLIER",
];

// 読み込みの型を付ける(swrFetcher の戻りは unknown のため。読み込みの中身は swrFetcher と同じ)
function fetchJson<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

export function useJournalPostingRules(enabled: boolean = true) {
  const [rules, setRules] = useState<Record<JournalEventType, JournalPostingRuleRecord> | null>(null);
  const [savingEventType, setSavingEventType] = useState<JournalEventType | null>(null);
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Partial<Record<JournalEventType, string>>>({});
  const { mutate } = useSWRConfig();

  const onLoadError = (err: unknown) => setMessage(err instanceof Error ? err.message : "仕訳ルールの取得に失敗しました");

  // 読み込みの応答で、編集中の仕訳ルール(rules)を初期化する
  const rulesRes = useSWR(enabled ? RULES_KEY : null, fetchJson<JournalPostingRuleRecord[]>, {
    ...RULES_FRESH_OPTIONS,
    onSuccess: (ruleList) => {
      const byEventType = {} as Record<JournalEventType, JournalPostingRuleRecord>;
      for (const rule of ruleList) {
        byEventType[rule.eventType] = rule;
      }
      setRules(byEventType);
    },
    onError: onLoadError,
  });
  // 勘定科目・税区分は選択肢のマスタ。失敗は画面上部の通知(masterLoadFailures)で知らせる(仕訳ルールのメッセージには出さない)
  const accountsRes = useSWR(enabled ? ACCOUNTS_KEY : null, fetchJson<AccountLookup[]>, masterSwrOptions("勘定科目マスタ"));
  // REQ-030 手順4a: 入金の差額の税の区分の選択肢(取得できなくても画面は出す)
  const taxRes = useSWR(enabled ? TAX_CATEGORIES_KEY : null, fetchJson<TaxCategoryLookup[]>, masterSwrOptions("税区分マスタ"));
  const accounts = accountsRes.data ?? [];
  const taxCategories = taxRes.data ?? [];
  const masterLoadFailures = useMasterLoadErrors([
    { label: "勘定科目マスタ", error: accountsRes.error, retry: accountsRes.mutate },
    { label: "税区分マスタ", error: taxRes.error, retry: taxRes.mutate },
  ]);
  const loading = !enabled || rulesRes.isValidating || accountsRes.isValidating || taxRes.isValidating;

  // 保存のあとに、仕訳ルール・勘定科目・税区分を読み直す
  const reload = useCallback(async () => {
    await Promise.all([mutate(RULES_KEY), mutate(ACCOUNTS_KEY), mutate(TAX_CATEGORIES_KEY)]);
  }, [mutate]);

  // 保存前のローカル編集のみをその場で更新する(サーバーへはsaveRuleで明示的に送信するまで反映しない)
  const updateRule = useCallback(
    (eventType: JournalEventType, patch: Partial<JournalPostingRuleRecord>) => {
      setRules((prev) => {
        if (!prev) return prev;
        return { ...prev, [eventType]: { ...prev[eventType], ...patch } };
      });
    },
    [],
  );

  const saveRule = useCallback(
    async (eventType: JournalEventType) => {
      if (!rules) return;
      const rule = rules[eventType];
      setSavingEventType(eventType);
      setMessage("");
      setErrors((prev) => ({ ...prev, [eventType]: undefined }));
      try {
        const result = await apiFetch<{ message?: string }>(`/api/journal-posting-rules/${eventType}`, {
          method: "PUT",
          json: {
            variableAccountPriority: rule.variableAccountPriority,
            variableAccountFallbackCode: rule.variableAccountFallbackCode,
            prepaidAccountCode: rule.prepaidAccountCode,
            advanceReceivedAccountCode: rule.advanceReceivedAccountCode,
            cashAccountCode: rule.cashAccountCode,
            payableAccountCode: rule.payableAccountCode,
            receivableAccountCode: rule.receivableAccountCode,
            taxAccountCode: rule.taxAccountCode,
            enabled: rule.enabled,
            memo: rule.memo,
            patterns: rule.patterns,
          },
          defaultErrorMessage: "仕訳ルールの更新に失敗しました",
        });
        setMessage(result.message || `仕訳ルール(${eventType})を更新しました`);
        await reload();
      } catch (err) {
        setErrors((prev) => ({
          ...prev,
          [eventType]: err instanceof Error ? err.message : "仕訳ルールの更新に失敗しました",
        }));
      } finally {
        setSavingEventType(null);
      }
    },
    [rules, reload],
  );

  // 組(区分×行の種類)の借方・貸方を変更する
  const updatePattern = useCallback(
    (eventType: JournalEventType, index: number, patch: Partial<JournalPostingPattern>) => {
      setRules((prev) => {
        if (!prev) return prev;
        const rule = prev[eventType];
        const patterns = rule.patterns.map((p, i) => (i === index ? { ...p, ...patch } : p));
        return { ...prev, [eventType]: { ...rule, patterns } };
      });
    },
    [],
  );

  return {
    // 取得できた種別だけを画面に出す(旧バックエンドが返さない種別で画面が壊れないようにする)
    eventTypes: EVENT_TYPES.filter((t) => rules?.[t]),
    rules,
    accounts,
    taxCategories,
    masterLoadFailures,
    loading,
    savingEventType,
    message,
    errors,
    updateRule,
    updatePattern,
    saveRule,
  };
}
