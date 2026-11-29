import { postJournalFromSource, type JournalSourceKind } from "./journal-sources";

/**
 * REQ-030 手順3: 単体入金(仮受金)・単体入金の紐づけ(仮受金の振替)、単体支払(仮払金)・単体支払の紐づけ(仮払金の振替)の仕訳を、登録・紐づけ(承認機能が有効なら承認)の時に自動で起こす。
 * 仕訳ルールが無効・勘定科目が未設定などで作れない時は、何も記録しない(「伝票を選んで仕訳を作る」画面に残り、設定の後にそこから作れる)。
 * 転記に失敗した時は、今までどおり失敗(FAILED)として残り、「再転記」でやり直せる。
 * 仕訳を作れなくても、元の操作(登録・紐づけ・承認)は取り消さない。結果は呼び出し元の応答の文言に添える
 */
export async function autoPostJournal(params: {
  db: D1Database;
  dbJournal: D1Database;
  kind: Extract<
    JournalSourceKind,
    "cash_receipt" | "cash_receipt_link" | "cash_disbursement" | "cash_disbursement_link" | "payment_receipt_adjustment" | "refund_to_customer" | "payment_disbursement_adjustment" | "refund_from_supplier"
  >;
  sourceRefId: string;
  performedById: string;
  // 入金の差額の消費税の端数処理(会社設定)
  companySettings?: KVNamespace;
}): Promise<{ posted: boolean; note: string }> {
  try {
    const outcome = await postJournalFromSource(params);
    if (!outcome.ok) {
      return {
        posted: false,
        note: `仕訳は作れませんでした(${outcome.message})。仕訳ルールを確かめ、「伝票を選んで仕訳を作る」画面から作ってください`,
      };
    }
    if (outcome.result.status === "FAILED") {
      return {
        posted: false,
        note: `仕訳の転記に失敗しました(${outcome.result.errorMessage || "不明なエラー"})。仕訳の転記の画面から再転記してください`,
      };
    }
    return { posted: true, note: "仕訳を作りました" };
  } catch (err) {
    console.error("仕訳の自動作成に失敗しました:", err);
    return { posted: false, note: "仕訳を作れませんでした。「伝票を選んで仕訳を作る」画面から作ってください" };
  }
}
