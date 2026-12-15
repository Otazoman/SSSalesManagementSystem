"use client";

import { useState, useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import { BillingCandidate, CashReceipt, CashReceiptFilters, PartnerLookup } from "../_types/cash-receipts";
import { todayJst } from "shared/date/jst-date";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { registerRefund } from "./refund-api";
import type { RefundPayload } from "../_types";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

const NO_PARTNERS: PartnerLookup[] = [];
const NO_ROWS: CashReceipt[] = [];

function fetchPartnerLookups(url: string): Promise<PartnerLookup[]> {
  return swrFetcher(url) as Promise<PartnerLookup[]>;
}

const INITIAL_FILTERS: CashReceiptFilters = { partnerId: "", status: "all", startDate: "", endDate: "" };

export interface RegisterForm {
  partnerId: string;
  receiptDate: string;
  amount: string;
  method: "BANK_TRANSFER" | "CASH" | "OTHER";
  memo: string;
}

export const emptyRegisterForm = (): RegisterForm => ({
  partnerId: "",
  receiptDate: todayJst(),
  amount: "",
  method: "BANK_TRANSFER",
  memo: "",
});

const buildQuery = (filters: CashReceiptFilters) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && !(key === "status" && value === "all")) params.set(key, value);
  }
  return params.toString();
};

// 単体入金(請求を介さない入金)の一覧・登録・請求への紐づけ・削除・CSV出力
export function useCashReceipts(enabled: boolean) {
  const confirm = useConfirm();
  // 取引先の選択肢(MASTER の preset・5分)。取れなくても一覧自体は表示できるため、失敗時は空にする
  const { data: partnerData, error: partnerError, mutate: mutatePartners } = useSWR<PartnerLookup[]>(
    enabled ? "/api/partners?status=all" : null,
    fetchPartnerLookups,
    MASTER_SWR_OPTIONS,
  );
  const partners = partnerData ?? NO_PARTNERS;
  const masterLoadFailures = useMasterLoadErrors([{ label: "取引先マスタ", error: partnerError, retry: mutatePartners }]);
  const [draft, setDraft] = useState<CashReceiptFilters>(INITIAL_FILTERS);
  // BUG-031: 他の一覧と同じく、条件を入力するとすぐ絞り込む(入力のたびに検索しないよう、少し待つ)
  const applied = useDebouncedValue(draft);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [showRegister, setShowRegister] = useState(false);
  const [registerForm, setRegisterForm] = useState<RegisterForm>(emptyRegisterForm());
  const [saving, setSaving] = useState(false);

  const [linkTarget, setLinkTarget] = useState<CashReceipt | null>(null);
  const [billingCandidates, setBillingCandidates] = useState<BillingCandidate[]>([]);

  const { mutate: mutateList } = useSWRConfig();
  // 入金の一覧(SWR)。キーは検索条件(入力は少し待ってから反映)の URL。条件が変わると新しいキーを読む
  const query = buildQuery(applied);
  const listKey = enabled ? `/api/sales-cash-receipts${query ? `?${query}` : ""}` : null;
  const { data: listData, isValidating: loading } = useSWR<CashReceipt[]>(
    listKey,
    (url: string) => swrFetcher(url) as Promise<CashReceipt[]>,
    {
      ...DOCUMENT_SWR_OPTIONS,
      // 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
      keepPreviousData: true,
      onError: (err) => setError(err instanceof Error ? err.message : "入金の取得に失敗しました"),
    },
  );
  const rows = listData ?? NO_ROWS;
  // 登録・消込・削除などの後に一覧を読み直す(今の条件のキーを読み直す)
  const load = useCallback(async () => {
    if (listKey === null) return;
    await mutateList(listKey, undefined, { revalidate: true });
  }, [listKey, mutateList]);

  const { download, downloading } = useCsvDownload({ fileNamePrefix: "cash_receipts", onError: setError });
  const handleDownloadCsv = () => {
    const query = buildQuery(applied);
    return download(`/api/sales-cash-receipts/csv-download${query ? `?${query}` : ""}`);
  };

  const changeDraft = <K extends keyof CashReceiptFilters>(key: K, value: CashReceiptFilters[K]) =>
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
      const res = await apiFetch<{ id: string; message?: string }>("/api/sales-cash-receipts/register", {
        method: "POST",
        json: {
          partnerId: registerForm.partnerId,
          receiptDate: registerForm.receiptDate,
          amount,
          method: registerForm.method,
          memo: registerForm.memo || null,
        },
        defaultErrorMessage: "入金の登録に失敗しました",
      });
      // REQ-030 手順3: 仕訳を作れたかどうかも伝えるため、サーバーの文言を出す
      setMessage(res.message ? `入金[${res.id}]: ${res.message}` : `入金[${res.id}]を登録しました`);
      setShowRegister(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "入金の登録に失敗しました");
    } finally {
      setSaving(false);
    }
  };

  // 紐づけ先の請求の候補(同じ取引先の、まだ全額消込されていない請求)
  const openLink = async (receipt: CashReceipt) => {
    setError("");
    setMessage("");
    setLinkTarget(receipt);
    setBillingCandidates([]);
    try {
      const data = await apiFetch<BillingCandidate[] | { data: BillingCandidate[] }>(
        `/api/sales-billing?partnerId=${encodeURIComponent(receipt.partnerId)}`,
      );
      const list = Array.isArray(data) ? data : data.data || [];
      setBillingCandidates(list.filter((b) => b.reconciliationStatus !== "RECONCILED"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "請求の取得に失敗しました");
    }
  };

  const submitLink = async (billingHeaderId: string) => {
    if (!linkTarget) return;
    setSaving(true);
    setError("");
    try {
      const res = await apiFetch<{ message?: string; reconciliationStatus?: string }>(
        `/api/sales-cash-receipts/${encodeURIComponent(linkTarget.id)}/link`,
        { method: "POST", json: { billingHeaderId }, defaultErrorMessage: "請求への紐づけに失敗しました" },
      );
      setMessage(res.message || "請求へ紐づけて消込しました");
      setLinkTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "請求への紐づけに失敗しました");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (receipt: CashReceipt) => {
    if (!(await confirm(`入金[${receipt.id}]を削除します。よろしいですか？`))) return;
    setError("");
    setMessage("");
    try {
      await apiFetch(`/api/sales-cash-receipts/${encodeURIComponent(receipt.id)}`, {
        method: "DELETE",
        defaultErrorMessage: "入金の削除に失敗しました",
      });
      setMessage("入金を削除しました");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "入金の削除に失敗しました");
    }
  };

  // REQ-030 手順4a: 単体入金の返金(返していない残りまで。仮受金 / 現金預金 の仕訳を自動で作る)
  const [refundTarget, setRefundTarget] = useState<CashReceipt | null>(null);
  const submitRefund = async (payload: RefundPayload) => {
    setError("");
    setMessage("");
    try {
      setMessage(await registerRefund(payload));
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "返金の登録に失敗しました");
      return false;
    }
  };

  // REQ-030 手順2: 請求への紐づけの解除(入金の承認が有効な時は、紐づけで作った入金の取消の承認を申請する)
  const unlink = async (receipt: CashReceipt) => {
    if (
      !(await confirm(
        `入金[${receipt.id}]の請求[${receipt.billingHeaderId ?? ""}]への紐づけを解除します。よろしいですか？\n(入金の承認が有効な時は、解除の承認を申請します)`,
      ))
    )
      return;
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>(`/api/sales-cash-receipts/${encodeURIComponent(receipt.id)}/unlink`, {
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
    billingCandidates,
    openLink,
    submitLink,
    remove,
    handleDownloadCsv,
    downloading,
  };
}
