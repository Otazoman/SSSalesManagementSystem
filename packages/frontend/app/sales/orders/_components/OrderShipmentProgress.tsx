"use client";

import useSWR from "swr";
import { OutsideInventoryNote, type OutsideInventoryLine } from "../../../_shared/ui/OutsideInventoryNote";
import { useRouter } from "next/navigation";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { ShipmentProgressItem } from "../_types";

const NO_ITEMS: ShipmentProgressItem[] = [];

function fetchShipmentProgress(url: string): Promise<ShipmentProgressItem[]> {
  return apiFetch<ShipmentProgressItem[]>(url, {
    defaultErrorMessage: "出荷状況の取得に失敗しました",
  });
}

interface OrderShipmentProgressProps {
  orderId: string;
  // REQ-011(1): 品目マスタに無い明細(直接入力)。出荷の対象外として表の下に灰色で出す
  outsideInventoryLines?: OutsideInventoryLine[];
}

// Item7残課題6: 承認済み受注の出荷状況(明細ごとの出荷済/残数量・倉庫別引当内訳)を表示し、
// 残数量がある明細から出荷指示(外部倉庫向け)・出庫(自社倉庫)の作成画面へ遷移する導線を提供する。
// 実際の作成フォームは/inventory/shipping側の既存フォームをクエリパラメータ経由でprefillする
// (このコンポーネント自体は作成処理を持たない。画面構成再編フェーズ7により旧
// /inventory/instructions・/inventory/stockは廃止され、出荷指示・出庫とも/inventory/shippingに統合)
export function OrderShipmentProgress({ orderId, outsideInventoryLines = [] }: OrderShipmentProgressProps) {
  const router = useRouter();
  // 出荷状況(DOCUMENT の preset)。取得に失敗した時はエラーを表示する
  const { data, error: loadError, isLoading } = useSWR<ShipmentProgressItem[]>(
    `/api/sales-orders/${encodeURIComponent(orderId)}/shipment-progress`,
    fetchShipmentProgress,
    DOCUMENT_SWR_OPTIONS,
  );
  const items = data ?? NO_ITEMS;
  const loading = isLoading;
  const error = loadError ? (loadError instanceof Error ? loadError.message : "取得に失敗しました") : "";

  // Item7残課題8: 出荷指示/出庫の業務フロー統一により、倉庫種別を問わず出荷指示を起点とする
  // (自社倉庫向けの出荷指示も作成できるようになったため、個別の出庫画面への導線は廃止した)
  // BUG-109: 直送の明細は発注の「直送完了」で出荷するため、出荷指示を作る対象に数えない
  const hasRemaining = items.some((item) => item.remainingQuantity > 0 && !item.isDirectShipment);
  const hasDirectRemaining = items.some((item) => item.remainingQuantity > 0 && item.isDirectShipment);

  if (loading) {
    return <p className="text-xs text-slate-600">出荷状況を読み込み中...</p>;
  }

  if (error) {
    return (
      <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-xs font-bold rounded-lg">
        ⚠️ {error}
      </div>
    );
  }

  return (
    <div className="space-y-3 pt-2 border-t border-slate-100">
      <h4 className="text-xs font-black text-slate-700">🚚 出荷状況(受注→出荷指示/出庫の消込)</h4>

      <table className="w-full text-xs text-left">
        <thead className="bg-slate-100 border-b border-slate-200 font-bold text-slate-600">
          <tr>
            <th className="p-2">品目</th>
            <th className="p-2 text-right">受注数量</th>
            <th className="p-2 text-right">出荷済</th>
            <th className="p-2 text-right">残数量</th>
            <th className="p-2">倉庫別引当内訳</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-slate-700">
          {items.map((item) => (
            <tr key={item.salesOrderItemId}>
              <td className="p-2 font-semibold text-slate-800">
                {item.itemName || item.itemId || "-"}
                {item.isDirectShipment && (
                  <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-violet-50 border border-violet-200 text-violet-800 text-[10px] font-bold">
                    直送
                  </span>
                )}
              </td>
              <td className="p-2 text-right font-mono">{item.quantity}</td>
              <td className="p-2 text-right font-mono">{item.shippedQuantity}</td>
              <td
                className={`p-2 text-right font-mono font-bold ${
                  item.remainingQuantity > 0 ? "text-amber-700" : "text-slate-900"
                }`}
              >
                {item.remainingQuantity}
              </td>
              <td className="p-2 text-slate-600">
                {item.reservations.length === 0
                  ? "-"
                  : item.reservations
                      .map((r) => `${r.warehouseName}(${r.warehouseType === "EXTERNAL" ? "外部" : "自社"}) ${r.reservedQuantity}`)
                      .join(" / ")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* REQ-011(2): 直接入力の明細は「一時保管から払出」で、一時保管の台帳から払い出す */}
      <OutsideInventoryNote
        lines={outsideInventoryLines.map((line) =>
          line.key.startsWith("direct-")
            ? line
            : {
                ...line,
                href: `/inventory/audit?tab=holdings&releaseSo=${encodeURIComponent(orderId)}&releaseSoItem=${encodeURIComponent(line.key)}`,
                actionLabel: "一時保管から払出",
              },
        )}
      />

      {hasDirectRemaining && (
        <p className="text-[11px] text-slate-700">
          「直送」の明細は出荷指示に含めません。発注の画面の「直送完了にする」で、得意先への納品を記録してください。
        </p>
      )}

      {hasRemaining && (
        <div className="flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            onClick={() => router.push(`/inventory/shipping?fromSalesOrderId=${encodeURIComponent(orderId)}`)}
            className="flex-1 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors"
          >
            🚚 出荷指示を作成する
          </button>
        </div>
      )}
    </div>
  );
}
