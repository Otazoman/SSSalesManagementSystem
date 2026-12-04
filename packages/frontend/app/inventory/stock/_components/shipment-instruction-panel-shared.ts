export const STATUS_OPTIONS = [
  { value: "", label: "🌐 すべて" },
  { value: "UNAPPROVED", label: "🟡 承認申請中" },
  { value: "APPROVED", label: "🟢 発行済み" },
  { value: "PARTIALLY_FULFILLED", label: "🟠 一部実績反映" },
  { value: "FULFILLED", label: "✅ 実績反映済み" },
  { value: "REMANDED", label: "🔴 差戻し" },
  { value: "CANCELED", label: "🔵 取下げ" },
];

export const inputClass =
  "w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900";

export const eligibleForPdf = (status: string) =>
    status === "APPROVED" ||
    status === "PARTIALLY_FULFILLED" ||
    status === "FULFILLED";
