import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { allocateDocumentTaxToLines, DEFAULT_TAX_ROUNDING_MODE, type TaxRoundingMode } from "report-renderer/compute-tax-amounts";

const DEFAULT_TAX_RATE = 0.1;

// 役割: 仕訳の材料の集計(明細・借貸の反転・消費税の割り振り・前払充当額)
export class PurchaseRecognitionJournalService {
  private repo: PurchaseRecognitionRepository;

  constructor(repo: PurchaseRecognitionRepository) {
    this.repo = repo;
  }

  // 仕訳の材料(明細の行・借貸を反転する区分か・発注の前払による充当額)を集める。
  // 「伝票を選んで仕訳を作る」(V-4。routes/admin/journal-sources/document-posting.ts)が使う。
  // 仕訳は承認確定時には自動転記しない(選択して作成する)
  async buildJournalInput(recognitionId: string, roundingMode: TaxRoundingMode = DEFAULT_TAX_ROUNDING_MODE) {
    const recognition = await this.repo.findRecognitionById(recognitionId);
    if (!recognition) return null;

    const items = await this.repo.findRecognitionItems(recognitionId);
    if (items.length === 0) return null;

    const [accountCodes, taxCategoryRates] = await Promise.all([
      this.repo.findItemAccountCodes(items.map((i) => i.itemId).filter((id): id is string => !!id)),
      this.repo.findTaxCategoryRates(),
    ]);

    // 追加要望L-2-a: 返品は金額を正のまま、借貸を反転して起票する(reverse)。
    // V-4: 値引・赤伝(訂正)も売上側と同じく借貸を反転する
    const isReverse = recognition.documentType !== "PURCHASE";
    // BUG-042: 明細ごとに端数処理せず、伝票の消費税(税率ごとに1回)を明細に割り振る。合計は伝票の消費税と必ず一致させる
    const rateOf = (code: string | null) =>
      code ? (taxCategoryRates.get(code) ?? DEFAULT_TAX_RATE) : DEFAULT_TAX_RATE;
    const lineTaxes = allocateDocumentTaxToLines(
      items.map((item) => ({ amount: item.amount, rate: rateOf(item.taxCategoryCode) })),
      roundingMode,
      recognition.taxAmount || 0,
    );
    const lines = items.map((item, index) => {
      const rate = rateOf(item.taxCategoryCode);
      const amount = item.amount;
      const taxAmount = lineTaxes[index];
      return {
        itemId: item.itemId,
        itemName: item.itemName || "",
        // K-2-b: 明細で個別に指定された勘定科目があれば品目マスタの科目より優先する
        itemAccountCode:
          item.accountCode || (item.itemId ? accountCodes.get(item.itemId) || null : null),
        amount,
        taxCategoryCode: item.taxCategoryCode,
        taxRate: rate,
        taxAmount,
        sourceRefItemId: item.id,
      };
    });

    // 発注がisPaid=trueの場合、前渡金充当額として今回の仕入金額(税込)全額を渡す
    // (前渡金額の内訳管理は本Phaseのスコープ外のため、全額前渡済みの発注を前提とした簡易対応)
    // BUG-128: 充当は仕入(PURCHASE)のときだけ。返品・値引・赤伝(訂正)は仕入を戻すだけにし、前渡金には戻さない
    let advanceAppliedAmount = 0;
    if (recognition.orderId && !isReverse) {
      const order = await this.repo.findOrderById(recognition.orderId);
      if (order?.isPaid) {
        advanceAppliedAmount = recognition.totalAmount; // BUG-047: totalAmount は税込
      }
    }

    return { recognition, lines, isReverse, advanceAppliedAmount };
  }
}
