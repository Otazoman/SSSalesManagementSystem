import {
  EXTRACT_DOCUMENT_TYPE_LABELS,
  EXTRACT_DOCUMENT_TYPES,
  EXTRACT_STATUSES,
  type ExtractDocumentType,
} from "shared/analytics/extract";
import { DOCUMENT_LIFECYCLE_STATUS } from "../../../_shared/status/document-lifecycle-status";

/** 画面の入力(空の文字は未指定) */
export interface ExtractForm {
  type: ExtractDocumentType;
  from: string;
  to: string;
  partnerId: string;
  itemId: string;
  status: string;
}

export const INITIAL_EXTRACT_FORM: ExtractForm = {
  type: "sales_invoices",
  from: "",
  to: "",
  partnerId: "",
  itemId: "",
  status: "",
};

/** 入力の内容から、API のクエリ文字列(先頭の ? は付けない)を作る。空の項目は省く */
export function buildExtractQuery(form: ExtractForm): string {
  const params = new URLSearchParams();
  params.set("type", form.type);
  const optional: Array<[string, string]> = [
    ["from", form.from],
    ["to", form.to],
    ["partnerId", form.partnerId],
    ["itemId", form.itemId],
    ["status", form.status],
  ];
  for (const [key, value] of optional) {
    if (value !== "") params.set(key, value);
  }
  return params.toString();
}

/** 種類を変えたら、その種類に無い状態の指定は外す */
export function changeExtractType(form: ExtractForm, type: ExtractDocumentType): ExtractForm {
  const allowed = EXTRACT_STATUSES[type];
  return { ...form, type, status: allowed.includes(form.status) ? form.status : "" };
}

/** 状態の表示名(伝票の共通の表示。請求の「発行済み」だけ別に持つ) */
export function extractStatusLabel(status: string): string {
  if (status === "ISSUED") return "🔵 発行済み";
  return DOCUMENT_LIFECYCLE_STATUS[status]?.label ?? status;
}

export const EXTRACT_TYPE_OPTIONS = EXTRACT_DOCUMENT_TYPES.map((type) => ({
  value: type,
  label: EXTRACT_DOCUMENT_TYPE_LABELS[type],
}));

/** 種類ごとの状態の選択肢 */
export function statusOptionsOf(type: ExtractDocumentType): Array<{ value: string; label: string }> {
  return EXTRACT_STATUSES[type].map((status) => ({ value: status, label: extractStatusLabel(status) }));
}
