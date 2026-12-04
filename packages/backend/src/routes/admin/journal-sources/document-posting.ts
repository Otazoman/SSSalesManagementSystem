import { postJournalBatch } from "../../../platform/journal/post-journal-batch";
import { buildItemLinkedJournalLines, resolveProjectName } from "../../../platform/journal/build-journal-lines";
import {
  PURCHASE_DOCUMENT_LABEL,
  SALES_DOCUMENT_LABEL,
  type JournalDraft,
  type PostJournalSourceResult,
} from "../../../platform/journal/journal-sources";
import { SalesInvoiceRepository } from "../../sales/invoices/sales-invoice.repository";
import { SalesInvoiceJournalService } from "../../sales/invoices/sales-invoice-journal.service";
import { PurchaseRecognitionRepository } from "../../purchase/recognitions/purchase-recognition.repository";
import { PurchaseRecognitionJournalService } from "../../purchase/recognitions/purchase-recognition-journal.service";
import { getTaxRoundingMode } from "../../../platform/tax/get-tax-rounding-mode";

// 売上・仕入を選んで仕訳にする(V-4)。明細の行の材料は、自動転記と同じ各業務サービスの
// buildJournalInput() から集め、貸借の行は共通の組み立て(build-journal-lines.ts)で作る。
// 値引・赤伝(訂正)・返品は、区分ごとの仕訳パターン(V-5)で借方・貸方を決める。

interface Params {
  db: D1Database;
  dbJournal: D1Database;
  // BUG-042: 消費税の端数処理(会社設定)を読むため
  companySettings: KVNamespace;
  sourceRefId: string;
  performedById: string;
}

type Failure = { ok: false; status: 400 | 404; message: string };
const fail = (status: 400 | 404, message: string): Failure => ({ ok: false, status, message });

// 仕訳にする前の内容(保存はしない)。仕訳の確認(プレビュー)と作成の両方で使う
export type PreparedJournal = { ok: true; draft: JournalDraft } | Failure;

// 売上の仕訳の内容を組み立てる(受注の前受金の充当を含む)
export async function prepareSalesInvoiceJournal(params: Pick<Params, "db" | "sourceRefId" | "companySettings">): Promise<PreparedJournal> {
  const repo = new SalesInvoiceRepository(params.db);
  const invoice = await repo.findInvoiceById(params.sourceRefId);
  if (!invoice) return fail(404, "対象の売上が見つかりません");
  if (invoice.status !== "APPROVED") return fail(400, "承認済みの売上だけを仕訳にできます");

  const input = await new SalesInvoiceJournalService(repo).buildJournalInput(params.sourceRefId, await getTaxRoundingMode(params.companySettings));
  if (!input) return fail(400, "明細が無い売上は仕訳にできません");

  const linesTotal = input.lines.reduce((s, l) => s + l.amount + l.taxAmount, 0);
  const orderAdvance = Math.min(input.orderAdvanceAppliedAmount, linesTotal);

  const built = await buildItemLinkedJournalLines(params.db, {
    eventType: "SALES",
    documentType: invoice.documentType,
    lines: input.lines,
    advanceAppliedAmount: orderAdvance,
  });
  if (!built.ok) return fail(400, built.reason);

  return {
    ok: true,
    draft: {
      sourceType: "sales_invoice",
      sourceRefId: params.sourceRefId,
      eventType: "SALES",
      entryDate: invoice.invoiceDate,
      description: `${SALES_DOCUMENT_LABEL[invoice.documentType] ?? "売上"}[${params.sourceRefId}]`,
      lines: built.lines,
      projectId: invoice.projectId,
      projectName: await resolveProjectName(params.db, invoice.projectId),
    },
  };
}

export async function postSalesInvoiceJournal(params: Params): Promise<PostJournalSourceResult> {
  const prepared = await prepareSalesInvoiceJournal(params);
  if (!prepared.ok) return prepared;
  const result = await postJournalBatch({ ...prepared.draft, db: params.db, dbJournal: params.dbJournal, performedById: params.performedById });
  return { ok: true, result };
}

// 仕入の仕訳の内容を組み立てる
export async function preparePurchaseRecognitionJournal(params: Pick<Params, "db" | "sourceRefId" | "companySettings">): Promise<PreparedJournal> {
  const repo = new PurchaseRecognitionRepository(params.db);
  const recognition = await repo.findRecognitionById(params.sourceRefId);
  if (!recognition) return fail(404, "対象の仕入が見つかりません");
  if (recognition.status !== "APPROVED") return fail(400, "承認済みの仕入だけを仕訳にできます");

  const input = await new PurchaseRecognitionJournalService(repo).buildJournalInput(params.sourceRefId, await getTaxRoundingMode(params.companySettings));
  if (!input) return fail(400, "明細が無い仕入は仕訳にできません");

  const built = await buildItemLinkedJournalLines(params.db, {
    eventType: "PURCHASE",
    documentType: recognition.documentType,
    lines: input.lines,
    advanceAppliedAmount: input.advanceAppliedAmount,
  });
  if (!built.ok) return fail(400, built.reason);

  return {
    ok: true,
    draft: {
      sourceType: "purchase_recognition",
      sourceRefId: params.sourceRefId,
      eventType: "PURCHASE",
      entryDate: recognition.recognitionDate,
      description: `${PURCHASE_DOCUMENT_LABEL[recognition.documentType] ?? "仕入"}[${params.sourceRefId}]`,
      lines: built.lines,
      projectId: recognition.projectId,
      projectName: await resolveProjectName(params.db, recognition.projectId),
    },
  };
}

export async function postPurchaseRecognitionJournal(params: Params): Promise<PostJournalSourceResult> {
  const prepared = await preparePurchaseRecognitionJournal(params);
  if (!prepared.ok) return prepared;
  const result = await postJournalBatch({ ...prepared.draft, db: params.db, dbJournal: params.dbJournal, performedById: params.performedById });
  return { ok: true, result };
}
