"use client";

import { useState } from "react";
import { todayJst } from "shared/date/jst-date";
import type { AnalyticsBacklogRow } from "shared/analytics/inventory";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { Button } from "../../../_shared/ui/Button";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import type { MasterOption } from "../_hooks/useAnalyticsMasters";
import { downloadCsv, toCsvText } from "../_lib/csv";
import { csvDateText, EMPTY_TEXT, formatJstDateText, formatQuantity } from "../_lib/format";
import { INPUT_CLASS, LABEL_CLASS, NOTE_CLASS, TD_CLASS, TD_EMPTY_CLASS, TD_RIGHT_CLASS, TH_CLASS, TH_RIGHT_CLASS } from "../_lib/styles";

const CSV_HEADERS = ["受注番号", "受注日", "取引先", "品目", "受注数量", "出荷済み", "残数", "納期", "引当数"];

interface Props {
  partners: MasterOption[];
  items: MasterOption[];
}

// 受注残: 承認済み受注の明細で、まだ出荷していない数量(受注数量 − 出荷済み数量 > 0)の一覧
export function BacklogTab({ partners, items }: Props) {
  const [partnerId, setPartnerId] = useState("");
  const [itemId, setItemId] = useState("");
  const [orderDateFrom, setOrderDateFrom] = useState("");
  const [orderDateTo, setOrderDateTo] = useState("");
  const [rows, setRows] = useState<AnalyticsBacklogRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const search = async () => {
    const params = new URLSearchParams();
    if (partnerId) params.set("partnerId", partnerId);
    if (itemId) params.set("itemId", itemId);
    if (orderDateFrom) params.set("orderDateFrom", orderDateFrom);
    if (orderDateTo) params.set("orderDateTo", orderDateTo);
    const query = params.toString();
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<AnalyticsBacklogRow[]>(
        `/api/analytics/inventory/backlog${query ? `?${query}` : ""}`,
        { defaultErrorMessage: "受注残の集計に失敗しました" },
      );
      setRows(data);
    } catch (err) {
      setRows(null);
      setError(err instanceof Error ? err.message : "受注残の集計に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  const clearConditions = () => {
    setPartnerId("");
    setItemId("");
    setOrderDateFrom("");
    setOrderDateTo("");
    setRows(null);
    setError("");
  };

  const downloadRows = () => {
    if (!rows) return;
    const csv = toCsvText(
      CSV_HEADERS,
      rows.map((r) => [
        r.salesOrderId,
        csvDateText(r.orderDate),
        r.partnerName ?? "",
        r.itemName ?? r.itemId,
        r.quantity,
        r.shippedQuantity,
        r.remainingQuantity,
        r.deliveryDate ?? "",
        r.reservedQuantity,
      ]),
    );
    downloadCsv(`受注残_${todayJst()}.csv`, csv);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-white p-4 rounded-xl border border-slate-200">
        <div>
          <label className={LABEL_CLASS} htmlFor="backlog-partner">取引先</label>
          <select id="backlog-partner" className={INPUT_CLASS} value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
            <option value="">すべて</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL_CLASS} htmlFor="backlog-item">品目</label>
          <select id="backlog-item" className={INPUT_CLASS} value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">すべて</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL_CLASS} htmlFor="backlog-from">受注日(から)</label>
          <input id="backlog-from" type="date" className={INPUT_CLASS} value={orderDateFrom} onChange={(e) => setOrderDateFrom(e.target.value)} />
        </div>
        <div>
          <label className={LABEL_CLASS} htmlFor="backlog-to">受注日(まで)</label>
          <input id="backlog-to" type="date" className={INPUT_CLASS} value={orderDateTo} onChange={(e) => setOrderDateTo(e.target.value)} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="primary" onClick={search} disabled={loading}>
          {loading ? "集計中..." : "集計する"}
        </Button>
        <Button type="button" variant="secondary" onClick={clearConditions}>
          条件をクリア
        </Button>
        <Button type="button" variant="secondary" onClick={downloadRows} disabled={!rows || rows.length === 0}>
          CSVをダウンロード
        </Button>
        {rows && <span className={NOTE_CLASS}>{rows.length.toLocaleString("ja-JP")} 件</span>}
      </div>

      <MessageBanner error={error} />

      {rows === null ? (
        <p className="text-sm text-slate-700">条件を指定して「集計する」を押してください。</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-700">該当する受注残はありません。</p>
      ) : (
        <TableScroll minWidth={1000}>
          <table className="min-w-full divide-y divide-slate-200">
            <thead>
              <tr>
                <th className={TH_CLASS}>受注番号</th>
                <th className={TH_CLASS}>受注日</th>
                <th className={TH_CLASS}>取引先</th>
                <th className={TH_CLASS}>品目</th>
                <th className={TH_RIGHT_CLASS}>受注数量</th>
                <th className={TH_RIGHT_CLASS}>出荷済み</th>
                <th className={TH_RIGHT_CLASS}>残数</th>
                <th className={TH_CLASS}>納期</th>
                <th className={TH_RIGHT_CLASS}>引当数</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.salesOrderItemId}>
                  <td className={TD_CLASS}>{r.salesOrderId}</td>
                  <td className={TD_CLASS}>{formatJstDateText(r.orderDate)}</td>
                  <td className={TD_CLASS}>{r.partnerName ?? EMPTY_TEXT}</td>
                  <td className={TD_CLASS}>{r.itemName ?? r.itemId}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.quantity)}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.shippedQuantity)}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.remainingQuantity)}</td>
                  <td className={r.deliveryDate ? TD_CLASS : TD_EMPTY_CLASS}>{r.deliveryDate ?? EMPTY_TEXT}</td>
                  <td className={TD_RIGHT_CLASS}>{formatQuantity(r.reservedQuantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}
