// 分析(extract): 伝票データの抽出の定義(種類・状態・条件・応答の形)。
// backend と frontend で同じ値を使う。列の定義(見出し・取り出し方)は backend 側にある。
import * as v from "valibot";
import { analyticsYmdSchema } from "./query-common";

/** 抽出できる伝票の種類 */
export const EXTRACT_DOCUMENT_TYPES = [
  "quotes",
  "sales_orders",
  "sales_invoices",
  "billing",
  "purchase_requisitions",
  "purchase_orders",
  "purchase_recognitions",
] as const;

export type ExtractDocumentType = (typeof EXTRACT_DOCUMENT_TYPES)[number];

export const EXTRACT_DOCUMENT_TYPE_LABELS: Record<ExtractDocumentType, string> = {
  quotes: "見積",
  sales_orders: "受注",
  sales_invoices: "売上",
  billing: "請求",
  purchase_requisitions: "購買申請",
  purchase_orders: "発注",
  purchase_recognitions: "仕入",
};

// 伝票の共通の状態(承認フローの状態)
const LIFECYCLE_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "PENDING_DELETION"] as const;

/** 種類ごとに、状態の絞り込みで指定できる値 */
export const EXTRACT_STATUSES: Record<ExtractDocumentType, readonly string[]> = {
  quotes: [...LIFECYCLE_STATUSES, "LOST"],
  sales_orders: LIFECYCLE_STATUSES,
  sales_invoices: LIFECYCLE_STATUSES,
  billing: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "ISSUED"],
  purchase_requisitions: LIFECYCLE_STATUSES,
  purchase_orders: LIFECYCLE_STATUSES,
  purchase_recognitions: LIFECYCLE_STATUSES,
};

/** 画面のプレビューに出す行数(先頭から) */
export const EXTRACT_PREVIEW_LIMIT = 100;

/** CSV の上限(明細の行数)。これを超える時は 400 にして、条件を絞るよう求める */
export const EXTRACT_CSV_MAX_ROWS = 10000;

/** 抽出の条件(クエリ)。from・to は伝票の日付(種類ごとの主な日付)の範囲。空の値は省く。from は to 以前にする */
export const ExtractQuerySchema = v.pipe(
  v.object({
    type: v.picklist(EXTRACT_DOCUMENT_TYPES, "種類を指定してください"),
    from: v.optional(analyticsYmdSchema),
    to: v.optional(analyticsYmdSchema),
    partnerId: v.optional(v.string()),
    itemId: v.optional(v.string()),
    status: v.optional(v.string()),
  }),
  v.check((q) => !q.from || !q.to || q.from <= q.to, "開始日は終了日以前にしてください"),
);

export type ExtractQuery = v.InferOutput<typeof ExtractQuerySchema>;

export const extractColumnSchema = v.object({
  key: v.string(),
  label: v.string(),
});

export type ExtractColumn = v.InferOutput<typeof extractColumnSchema>;

/** プレビューの1行。キーは columns の key(値は文字・数値・空) */
export const extractRowSchema = v.record(v.string(), v.nullable(v.union([v.string(), v.number()])));

export type ExtractRow = v.InferOutput<typeof extractRowSchema>;

/** 抽出(プレビュー)の応答 */
export const extractPreviewResponseSchema = v.object({
  type: v.picklist(EXTRACT_DOCUMENT_TYPES),
  columns: v.array(extractColumnSchema),
  rows: v.array(extractRowSchema),
  /** 条件に合う行の総数(明細の行数) */
  totalCount: v.number(),
  /** rows に入れた先頭の行数の上限 */
  previewLimit: v.number(),
});

export type ExtractPreviewResponse = v.InferOutput<typeof extractPreviewResponseSchema>;
