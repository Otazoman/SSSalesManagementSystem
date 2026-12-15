"use client";

import { useState, useCallback } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import { PaymentCandidate, CashDisbursement, CashDisbursementFilters, PartnerLookup } from "../_types/cash-disbursements";
import { todayJst } from "shared/date/jst-date";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { registerPurchaseRefund } from "./purchase-refund-api";
import type { RefundPayload } from "../../../_shared/refunds";

const NO_PARTNERS: never[] = [];
const NO_ROWS: CashDisbursement[] = [];
const INITIAL_FILTERS: CashDisbursementFilters = { partnerId: "", status: "all", startDate: "", endDate: "" };

export interface RegisterForm {
  partnerId: string;
  disbursementDate: string;
  amount: string;
  method: "BANK_TRANSFER" | "CASH" | "OTHER";
  memo: string;
}

export const emptyRegisterForm = (): RegisterForm => ({
  partnerId: "",
  disbursementDate: todayJst(),
  amount: "",
  method: "BANK_TRANSFER",
  memo: "",
});

const buildQuery = (filters: CashDisbursementFilters) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && !(key === "status" && value === "all")) params.set(key, value);
  }
  return params.toString();
};

// 単体支払(支払を介さない支払)の一覧・登録・支払への紐づけ・削除・CSV出力
export function useCashDisbursements(enabled: boolean) {
  const confirm = useConfirm();
  // 取引先の選択肢(マスタ。取れなくても一覧自体は表示できるため、エラーは何もしない)
  const partnersSwr = useSWR<PartnerLookup[]>(
    enabled ? "/api/partners?status=all" : null,
    (url: string) => swrFetcher(url) as Promise<PartnerLookup[]>,
    MASTER_SWR_OPTIONS,
  );
  const partners = partnersSwr.data ?? NO_PARTNERS;
  const masterLoadFailures = useMasterLoadErrors([{ label: "仕入先マスタ", error: partnersSwr.error, retry: partnersSwr.mutate }]);
  const [draft, setDraft] = useState<CashDisbursementFilters>(INITIAL_FILTERS);
  // BUG-031: 他の一覧と同じく、条件を入力するとすぐ絞り込む(入力のたびに検索しないよう、少し待つ)
  const applied = useDebouncedValue(draft);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [showRegister, setShowRegister] = useState(false);
  const [registerForm, setRegisterForm] = useState<RegisterForm>(emptyRegisterForm());
  const [saving, setSaving] = useState(false);

  const [linkTarget, setLinkTarget] = useState<CashDisbursement | null>(null);
  const [paymentCandidates, setPaymentCandidates] = useState<PaymentCandidate[]>([]);

  // 一覧は SWR(伝票の preset)。条件が変わると新しい key で読み、結果が来るまで前の一覧を残す
  const query = buildQuery(applied);
  const listSwr = useSWR<CashDisbursement[]>(
    enabled ? `/api/purchase-cash-disbursements${query ? `?${query}` : ""}` : null,
    (url: string) =>
      apiFetch<CashDisbursement[]>(url).catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "支払の取得に失敗しました");
        throw err;
      }),
    { ...DOCUMENT_SWR_OPTIONS, keepPreviousData: true },
  );
  const rows = listSwr.data ?? NO_ROWS;
  const loading = listSwr.isValidating;
  const { mutate: reloadList } = listSwr;
  const load = useCallback(async () => {
    await reloadList();
  }, [reloadList]);

  const { download, downloading } = useCsvDownload({ fileNamePrefix: "cash_disbursements", onError: setError });
  const handleDownloadCsv = () => {
    const query = buildQuery(applied);
    return download(`/api/purchase-cash-disbursements/csv-download${query ? `?${query}` : ""}`);
  };

  const changeDraft = <K extends keyof CashDisbursementFilters>(key: K, value: CashDisbursementFilters[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));
  const handleClear = () => setDraft(INITIAL_FILTERS);

  const openRegister = () => {
    setRegisterForm(emptyRegisterForm());
    setShowRegister(true);
  };

  const submitRegister = async () => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const amount = Number(registerForm.amount);
      const res = await apiFetch<{ id: string; message?: string }>("/api/purchase-cash-disbursements/register", {
        method: "POST",
        json: {
          partnerId: registerForm.partnerId,
          disbursementDate: registerForm.disbursementDate,
          amount,
          method: registerForm.method,
          memo: registerForm.memo || null,
        },
        defaultErrorMessage: "単体支払の登録に失敗しました",
      });
      // REQ-030 手順3: 仕訳を作れたかどうかも伝えるため、サーバーの文言を出す
      setMessage(res.message ? `単体支払[${res.id}]: ${res.message}` : `単体支払[${res.id}]を登録しました`);
      setShowRegister(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "単体支払の登録に失敗しました");
    } finally {
      setSaving(false);
    }
  };

  // 紐づけ先の支払の候補(同じ取引先の、まだ全額消込されていない支払)
  const openLink = async (disbursement: CashDisbursement) => {
    setError("");
    setMessage("");
    setLinkTarget(disbursement);
    setPaymentCandidates([]);
    try {
      const data = await apiFetch<PaymentCandidate[] | { data: PaymentCandidate[] }>(
        `/api/purchase-payments?partnerId=${encodeURIComponent(disbursement.partnerId)}`,
      );
      const list = Array.isArray(data) ? data : data.data || [];
      setPaymentCandidates(list.filter((b) => b.reconciliationStatus !== "RECONCILED"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "支払の取得に失敗しました");
    }
  };

  const submitLink = async (paymentHeaderId: string) => {
    if (!linkTarget) return;
    setSaving(true);
    setError("");
    try {
      const res = await apiFetch<{ message?: string; reconciliationStatus?: string }>(
        `/api/purchase-cash-disbursements/${encodeURIComponent(linkTarget.id)}/link`,
        { method: "POST", json: { paymentHeaderId }, defaultErrorMessage: "支払への紐づけに失敗しました" },
      );
      setMessage(res.message || "支払へ紐づけて消込しました");
      setLinkTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "支払への紐づけに失敗しました");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (disbursement: CashDisbursement) => {
    if (!(await confirm(`単体支払[${disbursement.id}]を削除します。よろしいですか？`))) return;
    setError("");
    setMessage("");
    try {
      await apiFetch(`/api/purchase-cash-disbursements/${encodeURIComponent(disbursement.id)}`, {
        method: "DELETE",
        defaultErrorMessage: "単体支払の削除に失敗しました",
      });
      setMessage("単体支払を削除しました");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "単体支払の削除に失敗しました");
    }
  };

  // REQ-030 手順4b: 単体支払の返金(返してもらっていない残りまで。現金預金 / 仮払金 の仕訳を自動で作る)
  const [refundTarget, setRefundTarget] = useState<CashDisbursement | null>(null);
  const submitRefund = async (payload: RefundPayload) => {
    setError("");
    setMessage("");
    try {
      setMessage(await registerPurchaseRefund(payload));
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "返金の登録に失敗しました");
      return false;
    }
  };

  // REQ-030 手順2: 支払への紐づけの解除(支払消込の承認が有効な時は、紐づけで作った支払の取消の承認を申請する)
  const unlink = async (disbursement: CashDisbursement) => {
    if (
      !(await confirm(
        `単体支払[${disbursement.id}]の支払[${disbursement.paymentHeaderId ?? ""}]への紐づけを解除します。よろしいですか？\n(支払消込の承認が有効な時は、解除の承認を申請します)`,
      ))
    )
      return;
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(`/api/purchase-cash-disbursements/${encodeURIComponent(disbursement.id)}/unlink`, {
        method: "POST",
        defaultErrorMessage: "紐づけの解除に失敗しました",
      });
      setMessage(data.message || "紐づけを解除しました");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "紐づけの解除に失敗しました");
    }
  };

  return {
    masterLoadFailures,
    refundTarget,
    setRefundTarget,
    submitRefund,
    unlink,
    rows,
    partners,
    draft,
    changeDraft,
    handleClear,
    loading,
    error,
    message,
    showRegister,
    setShowRegister,
    registerForm,
    setRegisterForm,
    openRegister,
    submitRegister,
    saving,
    linkTarget,
    setLinkTarget,
    paymentCandidates,
    openLink,
    submitLink,
    remove,
    handleDownloadCsv,
    downloading,
  };
}
