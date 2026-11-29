import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema";

// 仕訳パターン(V-5)。仕訳は「借方〇〇/貸方〇〇」の組(同じ金額)を並べて作る。
// どの組があるか(会計事象×伝票区分×行の種類)はここで固定し、各組の借方・貸方の科目を
// journal_posting_patterns に持つ。行が無い組は journal_posting_rules の役割別の科目から組み立てる。

export type PatternEventType = (typeof schema.journalPostingPatterns.$inferSelect)["eventType"];
export type PatternLineKind = "BODY" | "TAX" | "ADVANCE";
type Side = "DEBIT" | "CREDIT";

export interface PostingPatternSlot {
  eventType: PatternEventType;
  documentType: string;
  lineKind: PatternLineKind;
  // 売上高・仕入高など、品目の科目と消費税区分を持たせる側(本体の組のみ)
  itemSide: Side | null;
}

export interface PostingPattern {
  documentType: string;
  lineKind: PatternLineKind;
  debitFromItem: boolean;
  debitAccountCode: string | null;
  creditFromItem: boolean;
  creditAccountCode: string | null;
  // REQ-030 手順4a: 消費税の区分(入金の差額など、税込の金額から消費税を分ける事象の本体の組だけ。それ以外は null)
  taxCategoryCode?: string | null;
}

const ITEM_LINKED_SLOTS = (
  eventType: "SALES" | "PURCHASE",
  normalDocumentType: string,
): PostingPatternSlot[] => {
  // 売上は貸方、仕入は借方が品目の科目。返品・値引・赤伝(訂正)は反対側
  const normalItemSide: Side = eventType === "SALES" ? "CREDIT" : "DEBIT";
  const reverseItemSide: Side = normalItemSide === "CREDIT" ? "DEBIT" : "CREDIT";
  return [
    { eventType, documentType: normalDocumentType, lineKind: "BODY", itemSide: normalItemSide },
    { eventType, documentType: normalDocumentType, lineKind: "TAX", itemSide: null },
    { eventType, documentType: normalDocumentType, lineKind: "ADVANCE", itemSide: null },
    ...["RETURN", "DISCOUNT", "CORRECTION"].flatMap((documentType): PostingPatternSlot[] => [
      { eventType, documentType, lineKind: "BODY", itemSide: reverseItemSide },
      { eventType, documentType, lineKind: "TAX", itemSide: null },
    ]),
  ];
};

export const POSTING_PATTERN_SLOTS: PostingPatternSlot[] = [
  { eventType: "PREPAYMENT", documentType: "DEFAULT", lineKind: "BODY", itemSide: null },
  { eventType: "ADVANCE_RECEIPT", documentType: "DEFAULT", lineKind: "BODY", itemSide: null },
  { eventType: "RECEIPT", documentType: "DEFAULT", lineKind: "BODY", itemSide: null },
  // REQ-030 手順6: 前受請求の入金(現金預金 / 前受金)
  { eventType: "RECEIPT", documentType: "ADVANCE", lineKind: "BODY", itemSide: null },
  { eventType: "DISBURSEMENT", documentType: "DEFAULT", lineKind: "BODY", itemSide: null },
  // REQ-030 手順6: 前払の支払の支払(前渡金 / 現金預金)
  { eventType: "DISBURSEMENT", documentType: "ADVANCE", lineKind: "BODY", itemSide: null },
  // REQ-030 手順3: 仮受金(単体入金)。役割別の科目(V-5より前の設定方法)は無いため、組の借方・貸方を仕訳ルールの画面で設定する
  { eventType: "TEMPORARY_RECEIPT", documentType: "DEFAULT", lineKind: "BODY", itemSide: null },
  { eventType: "TEMPORARY_RECEIPT_CLEARING", documentType: "DEFAULT", lineKind: "BODY", itemSide: null },
  // REQ-030 手順6: 単体入金を前受請求へ紐づけた時(仮受金 / 前受金)
  { eventType: "TEMPORARY_RECEIPT_CLEARING", documentType: "ADVANCE", lineKind: "BODY", itemSide: null },
  // REQ-030 手順3b: 仮払金(単体支払)
  { eventType: "TEMPORARY_PAYMENT", documentType: "DEFAULT", lineKind: "BODY", itemSide: null },
  { eventType: "TEMPORARY_PAYMENT_CLEARING", documentType: "DEFAULT", lineKind: "BODY", itemSide: null },
  // REQ-030 手順6: 単体支払を前払の支払へ紐づけた時(前渡金 / 仮払金)
  { eventType: "TEMPORARY_PAYMENT_CLEARING", documentType: "ADVANCE", lineKind: "BODY", itemSide: null },
  // REQ-030 手順4a: 入金の差額(理由ごと。本体=理由の勘定 / 売掛金、消費税=仮払消費税・仮受消費税 / 売掛金。本体の組で税の区分を持つ)
  // REQ-030 手順6: 前受請求の差額は ADVANCE_理由(本体=理由の勘定 / 前受金)
  ...["FEE", "DISCOUNT", "OTHER", "ADVANCE_FEE", "ADVANCE_DISCOUNT", "ADVANCE_OTHER"].flatMap((documentType): PostingPatternSlot[] => [
    { eventType: "RECEIPT_ADJUSTMENT", documentType, lineKind: "BODY", itemSide: null },
    { eventType: "RECEIPT_ADJUSTMENT", documentType, lineKind: "TAX", itemSide: null },
  ]),
  // REQ-030 手順4a: 返金(得意先へ)。TEMPORARY=単体入金の返金(仮受金 / 現金預金)、RECEIVABLE=請求の返金(売掛金 / 現金預金)
  { eventType: "REFUND_TO_CUSTOMER", documentType: "TEMPORARY", lineKind: "BODY", itemSide: null },
  { eventType: "REFUND_TO_CUSTOMER", documentType: "RECEIVABLE", lineKind: "BODY", itemSide: null },
  // REQ-030 手順6: 前受請求の返金(前受金 / 現金預金)
  { eventType: "REFUND_TO_CUSTOMER", documentType: "ADVANCE", lineKind: "BODY", itemSide: null },
  // REQ-030 手順4b: 支払の差額(理由ごと。本体=買掛金 / 理由の勘定、消費税=買掛金 / 仮払消費税など。本体の組で税の区分を持つ)
  // REQ-030 手順6: 前払の支払の差額は ADVANCE_理由(本体=前渡金 / 理由の勘定)
  ...["FEE", "DISCOUNT", "OTHER", "ADVANCE_FEE", "ADVANCE_DISCOUNT", "ADVANCE_OTHER"].flatMap((documentType): PostingPatternSlot[] => [
    { eventType: "DISBURSEMENT_ADJUSTMENT", documentType, lineKind: "BODY", itemSide: null },
    { eventType: "DISBURSEMENT_ADJUSTMENT", documentType, lineKind: "TAX", itemSide: null },
  ]),
  // REQ-030 手順4b: 返金(仕入先から)。TEMPORARY=単体支払の返金(現金預金 / 仮払金)、PAYABLE=支払の返金(現金預金 / 買掛金)
  { eventType: "REFUND_FROM_SUPPLIER", documentType: "TEMPORARY", lineKind: "BODY", itemSide: null },
  { eventType: "REFUND_FROM_SUPPLIER", documentType: "PAYABLE", lineKind: "BODY", itemSide: null },
  // REQ-030 手順6: 前払の支払の返金(現金預金 / 前渡金)
  { eventType: "REFUND_FROM_SUPPLIER", documentType: "ADVANCE", lineKind: "BODY", itemSide: null },
  ...ITEM_LINKED_SLOTS("SALES", "SALE"),
  ...ITEM_LINKED_SLOTS("PURCHASE", "PURCHASE"),
];

export function slotsOf(eventType: PatternEventType): PostingPatternSlot[] {
  return POSTING_PATTERN_SLOTS.filter((s) => s.eventType === eventType);
}

export function findSlot(eventType: PatternEventType, documentType: string, lineKind: PatternLineKind) {
  return POSTING_PATTERN_SLOTS.find(
    (s) => s.eventType === eventType && s.documentType === documentType && s.lineKind === lineKind,
  );
}

type PostingRule = typeof schema.journalPostingRules.$inferSelect;

const pattern = (
  slot: PostingPatternSlot,
  debit: string | null,
  credit: string | null,
): PostingPattern => ({
  documentType: slot.documentType,
  lineKind: slot.lineKind,
  debitFromItem: slot.itemSide === "DEBIT",
  debitAccountCode: debit,
  creditFromItem: slot.itemSide === "CREDIT",
  creditAccountCode: credit,
});

// journal_posting_rules の役割別の科目から、V-5より前と同じ仕訳になるパターンを組み立てる
export function derivePatternFromRule(slot: PostingPatternSlot, rule: PostingRule | null): PostingPattern {
  const r = rule;
  const code = (key: keyof PostingRule) => (r ? ((r[key] as string | null) ?? null) : null);
  // REQ-030 手順6: 前受請求・前払の支払の組(前受金・前渡金の側)。役割別の科目の前受金・前渡金(設定されていれば)を使う
  const isAdvanceSlot = slot.documentType === "ADVANCE" || slot.documentType.startsWith("ADVANCE_");
  if (isAdvanceSlot) {
    const advanceReceived = code("advanceReceivedAccountCode");
    const prepaid = code("prepaidAccountCode");
    switch (slot.eventType) {
      case "RECEIPT": // 現金預金 / 前受金
        return pattern(slot, code("cashAccountCode"), advanceReceived);
      case "DISBURSEMENT": // 前渡金 / 現金預金
        return pattern(slot, prepaid, code("cashAccountCode"));
      case "TEMPORARY_RECEIPT_CLEARING": // 仮受金 / 前受金
        return pattern(slot, null, advanceReceived);
      case "TEMPORARY_PAYMENT_CLEARING": // 前渡金 / 仮払金
        return pattern(slot, prepaid, null);
      case "RECEIPT_ADJUSTMENT": // 理由の勘定 / 前受金
        return pattern(slot, null, advanceReceived);
      case "DISBURSEMENT_ADJUSTMENT": // 前渡金 / 理由の勘定
        return pattern(slot, prepaid, null);
      case "REFUND_TO_CUSTOMER": // 前受金 / 現金預金
        return pattern(slot, advanceReceived, code("cashAccountCode"));
      case "REFUND_FROM_SUPPLIER": // 現金預金 / 前渡金
        return pattern(slot, code("cashAccountCode"), prepaid);
    }
  }
  switch (slot.eventType) {
    case "PREPAYMENT": // 前渡金 / 現金預金
      return pattern(slot, code("prepaidAccountCode"), code("cashAccountCode"));
    case "ADVANCE_RECEIPT": // 現金預金 / 前受金
      return pattern(slot, code("cashAccountCode"), code("advanceReceivedAccountCode"));
    case "RECEIPT": // 現金預金 / 売掛金
      return pattern(slot, code("cashAccountCode"), code("receivableAccountCode"));
    case "DISBURSEMENT": // 買掛金 / 現金預金
      return pattern(slot, code("payableAccountCode"), code("cashAccountCode"));
    case "TEMPORARY_RECEIPT": // 現金預金 / 仮受金(仮受金の役割別の科目は無いため、貸方は組で設定する)
      return pattern(slot, code("cashAccountCode"), null);
    case "TEMPORARY_RECEIPT_CLEARING": // 仮受金 / 売掛金(借方は組で設定する)
      return pattern(slot, null, code("receivableAccountCode"));
    case "TEMPORARY_PAYMENT": // 仮払金 / 現金預金(借方は組で設定する)
      return pattern(slot, null, code("cashAccountCode"));
    case "TEMPORARY_PAYMENT_CLEARING": // 買掛金 / 仮払金(貸方は組で設定する)
      return pattern(slot, code("payableAccountCode"), null);
    case "RECEIPT_ADJUSTMENT": // 理由の勘定(支払手数料・売上値引など) / 売掛金。借方は組で設定する(消費税の組の借方も)
      return pattern(slot, null, code("receivableAccountCode"));
    case "REFUND_TO_CUSTOMER": // 仮受金 / 現金預金(単体入金)、売掛金 / 現金預金(請求)
      return pattern(slot, slot.documentType === "RECEIVABLE" ? code("receivableAccountCode") : null, code("cashAccountCode"));
    case "DISBURSEMENT_ADJUSTMENT": // 買掛金 / 理由の勘定(支払手数料・仕入値引など)。貸方は組で設定する(消費税の組の貸方も)
      return pattern(slot, code("payableAccountCode"), null);
    case "REFUND_FROM_SUPPLIER": // 現金預金 / 仮払金(単体支払)、現金預金 / 買掛金(支払)
      return pattern(slot, code("cashAccountCode"), slot.documentType === "PAYABLE" ? code("payableAccountCode") : null);
  }

  const isSales = slot.eventType === "SALES";
  const fixed = code(isSales ? "receivableAccountCode" : "payableAccountCode"); // 売掛金 / 買掛金
  const variable = code("variableAccountFallbackCode"); // 売上高 / 仕入高(品目に科目が無い場合)
  const tax = code("taxAccountCode"); // 仮受消費税 / 仮払消費税
  const advance = code(isSales ? "advanceReceivedAccountCode" : "prepaidAccountCode"); // 前受金 / 前渡金
  // 通常(売上・仕入)で借方になる科目を、返品・値引・赤伝(訂正)では貸方にする
  const normal = slot.documentType === (isSales ? "SALE" : "PURCHASE");
  const orient = (salesDebit: string | null, salesCredit: string | null) => {
    const [debit, credit] = isSales ? [salesDebit, salesCredit] : [salesCredit, salesDebit];
    return normal ? pattern(slot, debit, credit) : pattern(slot, credit, debit);
  };

  switch (slot.lineKind) {
    case "BODY": // 売上: 売掛金 / 売上高、仕入: 仕入高 / 買掛金
      return orient(fixed, variable);
    case "TAX": // 売上: 売掛金 / 仮受消費税、仕入: 仮払消費税 / 買掛金
      return orient(fixed, tax);
    case "ADVANCE": // 売上: 前受金 / 売掛金、仕入: 買掛金 / 前渡金
      return orient(advance, fixed);
  }
}

// 事象の全パターン。保存済みの行を優先し、無い組はルールの役割別の科目から組み立てる
export function mergePatterns(
  eventType: PatternEventType,
  rule: PostingRule | null,
  saved: (typeof schema.journalPostingPatterns.$inferSelect)[],
): PostingPattern[] {
  return slotsOf(eventType).map((slot) => {
    const row = saved.find((p) => p.documentType === slot.documentType && p.lineKind === slot.lineKind);
    if (!row) return derivePatternFromRule(slot, rule);
    return {
      documentType: row.documentType,
      lineKind: row.lineKind,
      debitFromItem: row.debitFromItem,
      debitAccountCode: row.debitAccountCode,
      creditFromItem: row.creditFromItem,
      creditAccountCode: row.creditAccountCode,
      taxCategoryCode: row.taxCategoryCode ?? null,
    };
  });
}

export async function loadPatterns(
  db: D1Database,
  eventType: PatternEventType,
  rule: PostingRule | null,
): Promise<PostingPattern[]> {
  const mainDb = drizzle(db, { schema });
  const saved = await mainDb
    .select()
    .from(schema.journalPostingPatterns)
    .where(eq(schema.journalPostingPatterns.eventType, eventType));
  return mergePatterns(eventType, rule, saved);
}

export const PATTERN_DOCUMENT_TYPE_LABEL: Record<string, string> = {
  DEFAULT: "",
  // REQ-030 手順6
  ADVANCE: "前受・前払",
  ADVANCE_FEE: "前受・前払の振込手数料",
  ADVANCE_DISCOUNT: "前受・前払の値引",
  ADVANCE_OTHER: "前受・前払のその他",
  // REQ-030 手順4a
  FEE: "振込手数料",
  OTHER: "その他",
  TEMPORARY: "単体入金・単体支払の返金",
  RECEIVABLE: "請求の返金",
  PAYABLE: "支払の返金",
  SALE: "売上",
  PURCHASE: "仕入",
  RETURN: "返品",
  DISCOUNT: "値引",
  CORRECTION: "赤伝(訂正)",
};

export const PATTERN_LINE_KIND_LABEL: Record<PatternLineKind, string> = {
  BODY: "本体",
  TAX: "消費税",
  ADVANCE: "前受・前渡の充当",
};

// 画面・エラーメッセージ用の組の名前(例: 「返品・消費税」)。品目に連動しない事象は「本体」だけ
export function slotLabel(slot: Pick<PostingPatternSlot, "documentType" | "lineKind">): string {
  const doc = PATTERN_DOCUMENT_TYPE_LABEL[slot.documentType] ?? slot.documentType;
  return doc ? `${doc}・${PATTERN_LINE_KIND_LABEL[slot.lineKind]}` : PATTERN_LINE_KIND_LABEL[slot.lineKind];
}
