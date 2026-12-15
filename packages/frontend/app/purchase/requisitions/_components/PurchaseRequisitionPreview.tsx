"use client";

import { SidePanel } from "../../../_shared/ui/SidePanel";
import { formatJstDate } from "shared/date/jst-date";
import { PurchaseRequisitionRecord } from "../_types";
import { usePartnerNames, useProductNames } from "../../../_shared/hooks/use-master-names";

// BUG-099: 一覧の「内容確認」で開く、購買申請の参照用パネル(見積の QuotePreview と同じ形)
interface PurchaseRequisitionPreviewProps {
  requisition: PurchaseRequisitionRecord | null;
  onClose: () => void;
}

const CATEGORY_LABEL: Record<string, string> = {
  ONE_TIME: "都度",
  PERIODIC: "定期",
  PREPAYMENT: "前払",
};

export function PurchaseRequisitionPreview({ requisition, onClose }: PurchaseRequisitionPreviewProps) {
  // 表示する申請の取引先・品目だけ、名前を by-ids で読む(PERF-13)
  const partnerNameOf = usePartnerNames([requisition?.partnerId]);
  const productNameOf = useProductNames((requisition?.items ?? []).map((item) => item.itemId));
  if (!requisition) return null;

  // 取引先の名前は、読めたマスタの名前。まだ読めない・見つからない時は保存されている名前を出す
  const masterName = partnerNameOf(requisition.partnerId);
  const supplierName =
    requisition.partnerInputType === "DIRECT"
      ? requisition.partnerName
      : masterName && masterName !== requisition.partnerId
        ? masterName
        : (requisition.partnerName ?? requisition.partnerId);
  const itemNameOf = (itemId: string, itemName?: string | null) =>
    itemName || productNameOf(itemId) || itemId || "品目項目";

  return (
    <SidePanel eyebrow={requisition.id} title="購買申請プレビュー内容の最終確認" onClose={onClose}>
      <div>
        <label className="text-slate-600 font-bold block text-[10px]">申請件名 / タイトル</label>
        <div className="font-bold text-slate-800 text-sm mt-0.5">{requisition.title || "(無題の購買申請)"}</div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-slate-600 font-bold block text-[10px]">仕入先</label>
          <div className="font-bold text-slate-800 mt-0.5">{supplierName || "未設定"}</div>
        </div>
        <div>
          <label className="text-slate-600 font-bold block text-[10px]">申請日 / 購買区分</label>
          <div className="font-bold text-slate-800 mt-0.5">
            {requisition.createdAt ? formatJstDate(new Date(requisition.createdAt)) : "-"} /{" "}
            {CATEGORY_LABEL[requisition.requestType] || requisition.requestType}
          </div>
        </div>
      </div>
      <div className="border-t border-slate-100 pt-3">
        <label className="text-slate-600 font-bold block text-[10px] mb-1">申請構成明細</label>
        <div className="divide-y border border-slate-200 rounded-lg bg-slate-50/50 overflow-hidden">
          {(requisition.items ?? []).length === 0 && (
            <div className="p-2 bg-white text-slate-700">明細がありません</div>
          )}
          {(requisition.items ?? []).map((item, idx) => (
            <div key={item.id ?? idx} className="p-2 flex justify-between items-center bg-white">
              <div className="truncate pr-2">
                <div className="font-bold text-slate-800 truncate">{itemNameOf(item.itemId, item.itemName)}</div>
                <div className="text-[10px] text-slate-600">
                  数量: {item.quantity} × 単価: ¥{Number(item.estimatedUnitPrice || 0).toLocaleString()}
                </div>
              </div>
              <div className="font-mono font-bold text-slate-900">
                ¥{(Number(item.quantity || 0) * Number(item.estimatedUnitPrice || 0)).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="border-t border-slate-100 pt-3">
        <label className="text-slate-600 font-bold block text-[10px] mb-1">添付</label>
        {(requisition.attachments ?? []).length === 0 ? (
          <div className="text-slate-600">なし</div>
        ) : (
          <ul className="space-y-1">
            {(requisition.attachments ?? []).map((att, idx) => (
              <li key={att.id ?? idx} className="text-slate-800 break-all">
                {att.downloadUrl ? (
                  <a
                    href={att.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-indigo-700 underline hover:text-indigo-900"
                  >
                    📎 {att.fileName}
                  </a>
                ) : (
                  <span>📎 {att.fileName}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="pt-2 text-right text-sm">
        <span className="text-slate-600 font-medium">合計金額(税込):</span>{" "}
        <span className="font-black text-indigo-600 text-sm">¥{Number(requisition.totalAmount || 0).toLocaleString()}</span>
      </div>
    </SidePanel>
  );
}
