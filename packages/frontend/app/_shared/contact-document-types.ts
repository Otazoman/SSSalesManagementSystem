/**
 * 担当者マスタで「メールで送る帳票」を選ぶ際の帳票種別と表示名(V-5)。
 * 帳票種別のキー・表示名の定義元(source of truth)は packages/report-renderer/src/contact-document-types.ts。
 * このファイルはそこから選択肢(OPTIONS)を作り、選択肢の判定・集計の関数だけを持つ。
 * バックエンドの backend/src/constants/contact-document-types.ts も同じ定義元から導出する。
 */
import {
  PARTNER_CONTACT_DOCUMENT_TYPE_LABELS,
  PARTNER_CONTACT_DOCUMENT_TYPES,
  WAREHOUSE_CONTACT_DOCUMENT_TYPE_LABELS,
  WAREHOUSE_CONTACT_DOCUMENT_TYPES,
} from "report-renderer/contact-document-types";

export interface DocumentTypeOption {
  value: string;
  label: string;
}

/** 取引先担当者向け。売上関連書類は内訳(売上/返品/値引/赤伝(訂正))ごとに選べる */
export const PARTNER_CONTACT_DOCUMENT_TYPE_OPTIONS: DocumentTypeOption[] = PARTNER_CONTACT_DOCUMENT_TYPES.map(
  (value) => ({ value, label: PARTNER_CONTACT_DOCUMENT_TYPE_LABELS[value] }),
);

/** 倉庫担当者向け */
export const WAREHOUSE_CONTACT_DOCUMENT_TYPE_OPTIONS: DocumentTypeOption[] = WAREHOUSE_CONTACT_DOCUMENT_TYPES.map(
  (value) => ({ value, label: WAREHOUSE_CONTACT_DOCUMENT_TYPE_LABELS[value] }),
);

/** 売上関連書類の内訳(SALE/RETURN/DISCOUNT/CORRECTION)→帳票種別のキー */
export function salesInvoiceContactDocumentType(documentType: string): string {
  return `sales_invoice_${documentType.toLowerCase()}`;
}

/**
 * 担当者の候補を、その帳票を送る設定のものだけに絞る。
 * documentTypes が無い担当者(旧API)は、絞り込まずに候補に含める(バックエンドが最終判定する)。
 */
export function filterContactsByDocumentType<
  T extends { documentTypes?: string[] },
>(contacts: readonly T[], documentType: string): T[] {
  return contacts.filter(
    (c) => !c.documentTypes || c.documentTypes.includes(documentType),
  );
}

/** 一覧などに出す短い表示(すべて=「すべての帳票」、なし=「なし」、それ以外は表示名を「、」でつなぐ) */
export function summarizeDocumentTypes(
  selected: readonly string[] | undefined,
  options: readonly DocumentTypeOption[],
): string {
  const values = (selected ?? []).filter((v) =>
    options.some((o) => o.value === v),
  );
  if (values.length === 0) return "なし";
  if (values.length === options.length) return "すべての帳票";
  return options
    .filter((o) => values.includes(o.value))
    .map((o) => o.label)
    .join("、");
}
