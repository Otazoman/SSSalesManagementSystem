"use client";

import { useState } from "react";
import { todayJst } from "shared/date/jst-date";
import type { AnalyticsPurchaseBacklogRow } from "shared/analytics/inventory";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { Button } from "../../../_shared/ui/Button";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import type { MasterOption } from "../_hooks/useAnalyticsMasters";
import { downloadCsv, toCsvText } from "../_lib/csv";
import { csvDateText, EMPTY_TEXT, formatJstDateText, formatQuantity } from "../_lib/format";
import { INPUT_CLASS, LABEL_CLASS, NOTE_CLASS, TD_CLASS, TD_EMPTY_CLASS, TD_RIGHT_CLASS, TH_CLASS, TH_RIGHT_CLASS } from "../_lib/styles";

const CSV_HEADERS = ["発注番号", "発注日", "仕入先", "品目", "発注数量", "入荷済み", "残数", "納期", "納期超過"];

interface Props {
  suppliers: MasterOption[];
  items: MasterOption[];
}

// 発注残: 承認済み発注の明細で、まだ入荷していない数量(発注数量 − 入荷済数量 > 0)の一覧。納期を過ぎたものに印を付ける
export function PurchaseBacklogTab({ suppliers, items }: Props) {
  const [partnerId, setPartnerId] = useState("");
  const [itemId, setItemId] = useState("");
  const [orderDateFrom, setOrderDateFrom] = useState("");
  const [orderDateTo, setOrderDateTo] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [rows, setRows] = useState<AnalyticsPurchaseBacklogRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const search = async () => {
    const params = new URLSearchParams();
    if (partnerId) params.set("partnerId", partnerId);
    if (itemId) params.set("itemId", itemId);
    if (orderDateFrom) params.set("orderDateFrom", orderDateFrom);
    if (orderDateTo) params.set("orderDateTo", orderDateTo);
    if (overdueOnly) params.set("overdueOnly", "true");
    const query = params.toString();
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<AnalyticsPurchaseBacklogRow[]>(
        `/api/analytics/inventory/purchase-backlog${query ? `?${query}` : ""}`,
        { defaultErrorMessage: "発注残の集計に失敗しました" },
      );
      setRows(data);
    } catch (err) {
      setRows(null);
      setError(err instanceof Error ? err.message : "発注残の集計に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  const clearConditions = () => {
    setPartnerId("");
    setItemId("");
    setOrderDateFrom("");
    setOrderDateTo("");
    setOverdueOnly(false);
    setRows(null);
    setError("");
  };

  const downloadRows = () => {
    if (!rows) return;
    const csv = toCsvText(
      CSV_HEADERS,
      rows.map((r) => [
        r.purchaseOrderId,
        csvDateText(r.orderDate),
        r.partnerName ?? "",
        r.itemName ?? r.itemId,
        r.quantity,
        r.receivedQuantity,
        r.remainingQuantity,
        r.deliveryDate ?? "",
        r.overdue ? "納期超過" : "",
      ]),
    );
    downloadCsv(`発注残_${todayJst()}.csv`, csv);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-white p-4 rounded-xl border border-slate-200">
        <div>
          <label className={LABEL_CLASS} htmlFor="purchase-backlog-partner">仕入先</label>
          <select id="purchase-backlog-partner" className={INPUT_CLASS} value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
            <option value="">すべて</option>
            {suppliers.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL_CLASS} htmlFor="purchase-backlog-item">品目</label>
          <select id="purchase-backlog-item" className={INPUT_CLASS} value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">すべて</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL_CLASS} htmlFor="purchase-backlog-from">発注日(から)</label>
          <input id="purchase-backlog-from" type="date" className={INPUT_CLASS} value={orderDateFrom} onChange={(e) => setOrderDateFrom(e.target.value)} />
        </div>
        <div>
          <label className={LABEL_CLASS} htmlFor="purchase-backlog-to">発注日(まで)</label>
          <input id="purchase-backlog-to" type="date" className={INPUT_CLASS} value={orderDateTo} onChange={(e) => setOrderDateTo(e.target.value)} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="primary" onClick={search} disabled={loading}>
          {loading ? "集計中..." : "集計する"}
        </Button>
        <Button type="button" variant="secondary" onClick={clearConditions}>
          条件をクリア
        </Button>
        <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-slate-300"
            checked={overdueOnly}
            onChange={(e) => setOverdueOnly(e.target.checked)}
          />
          納期超過のみ
        </label>
        <Button type="button" variant="secondary" onClick={downloadRows} disabled={!rows || rows.length === 0}>
          CSVをダウンロード
        </Button>
        {rows && <span className={NOTE_CLASS}>{rows.length.toLocaleString("ja-JP")} 件</span>}
      </div>

      <MessageBanner error={error} />

      {rows === null ? (
        <p className="text-sm text-slate-700">条件を指定して「集計する」を押してください。</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-700">該当する発注残はありません。</p>
      ) : (
        <TableScroll minWidth={1000}>
          <table className="min-w-full divide-y divide-slate-200">
            <thead>
              <tr>
                <th className={TH_CLASS}>発注番号</th>
                <th className={TH_CLASS}>発注日</th>
                <th className={TH_CLASS}>仕入先</th>
                <th className={TH_CLASS}>品目</th>
                <th className={TH_RIGHT_CLASS}>発注数量</th>
                <th className={TH_RIGHT_CLASS}>入荷済み</th>
                <th className={TH_RIGHT_CLASS}>残数</th>
                <th className={TH_CLASS}>納期</th>
                <th className={TH_CLASS}>納期超過</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.orderItemId}>
                  <td className={TD_CLASS}>{r.purchaseOrderId}</td>
                  <td className={TD_CLASS}>{formatJstDateText(r.orderDate)}</td>
                  <td className={TD_CLASS}>{r.partnerName ?? EMPTY_TEXT}</td>
                  <td className={TD_CLASS}>{r.itemName ?? r.itemId}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.quantity)}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.receivedQuantity)}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.remainingQuantity)}</td>
                  <td className={r.deliveryDate ? TD_CLASS : TD_EMPTY_CLASS}>{r.deliveryDate ?? EMPTY_TEXT}</td>
                  <td className={TD_CLASS}>
                    {r.overdue && (
                      <span className="inline-flex rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-red-800">納期超過</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}
