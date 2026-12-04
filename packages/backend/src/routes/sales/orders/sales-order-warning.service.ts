import { previewStockShortage, WarehouseStockReservationRepository } from "../../../platform/inventory/warehouse-stock-reservation.repository";
import { SalesOrderRepository } from "./sales-order.repository";
import type { RequestScope } from "../../../platform/http/request-scope";

// 受注の与信・在庫の警告(いずれも非ブロッキング。保存・承認申請の結果の warning に含める)
export class SalesOrderWarningService {
  private repo: SalesOrderRepository;
  private scope: RequestScope;

  constructor(repo: SalesOrderRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // Item7: 与信確認は警告のみ(保存・確定自体はブロックしない)。承認ワークフローのON/OFFに
  // 関わらず常に実施する(ユーザー確認済み: 下書き保存時点で早期に知らせ、その後の対応
  // (承認申請する/内容を見直す等)は利用者の判断に委ねる)
  async buildCreditWarning(
    partnerId: string | null | undefined,
    totalAmount: number,
    excludeOrderId?: string,
  ): Promise<string | undefined> {
    if (!partnerId) return undefined;
    const partner = await this.repo.findPartnerById(partnerId);
    if (!partner || !(partner.creditLimit > 0)) return undefined;

    // Item7時点の近似値: 承認済み受注の合計を「受注残」とみなす。
    // Item8(売上)実装後は「未回収売上分の加算」「請求済み分の控除」への拡張が必要
    const approvedSum = await this.repo.findApprovedOrderTotalByPartner(partnerId, excludeOrderId);
    const projectedTotal = approvedSum + (totalAmount || 0);
    if (projectedTotal > partner.creditLimit) {
      return `与信限度額を超過しています(限度額: ${partner.creditLimit}円 / 承認済み受注残+今回: ${projectedTotal}円)`;
    }
    return undefined;
  }

  // Item7残課題2-5: 倉庫単位引当の結果、不足(バックオーダー)が発生した明細があれば
  // 与信警告と同じ非ブロッキングのamber警告メッセージを組み立てる
  buildBackorderWarning(
    results: Map<string, { backorderedQuantity: number }>,
  ): string | undefined {
    const backorderedCount = [...results.values()].filter((r) => r.backorderedQuantity > 0).length;
    if (backorderedCount === 0) return undefined;
    return `在庫不足のため引当できなかった明細が${backorderedCount}件あります(バックオーダー)。在庫確保後、在庫一覧または受注画面から再引当を行ってください`;
  }

  // Item7残課題2-5: 与信警告と同じ非ブロッキングの事前チェック。実際の引当は行わず、
  // 「まず全体(全倉庫合算)で足りるか」→「倉庫内訳を指定している場合はその倉庫単体でも足りるか」を
  // 保存(新規作成/更新)・承認申請提出のいずれの時点でも、承認フラグのON/OFFに関わらず表示する
  // 型の食い違い(見つかった分): previewStockShortage は WarehouseAwareOrderItem(id 必須)を要求するが、
  // 呼び出し元(sales-order-crud.service.ts の保存時)は id の無い明細を渡すため、ここでは any のままにする
  async buildStockPreviewWarning(items: any[]): Promise<string | undefined> {
    const warehouseReservationRepo = new WarehouseStockReservationRepository(this.scope.env.DB);
    const shortages = await previewStockShortage(warehouseReservationRepo, items);
    if (shortages.length === 0) return undefined;

    const parts = shortages.map((s) => {
      if (s.totalAvailable < s.requestedQuantity) {
        return `${s.itemId}(必要 ${s.requestedQuantity} / 全倉庫合計在庫 ${s.totalAvailable})`;
      }
      const detail = s.warehouseShortfalls
        .map((w) => `${w.warehouseId}: 必要 ${w.requested} / 在庫 ${w.available}`)
        .join(", ");
      return `${s.itemId}(指定倉庫の在庫が不足: ${detail})`;
    });
    return `在庫が不足している可能性がある明細があります: ${parts.join(" / ")}`;
  }
}
