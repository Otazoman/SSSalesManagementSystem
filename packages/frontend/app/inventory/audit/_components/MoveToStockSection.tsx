"use client";

import { useState } from "react";
import { Button } from "../../../_shared/ui/Button";
import { FormField, formFieldInputClass } from "../../../_shared/ui/FormField";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { ProductSearchSelect } from "../../../_shared/ui/ProductSearchSelect";
import { LocationSearchSelect } from "../../../_shared/ui/LocationSearchSelect";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { todayJst } from "shared/date/jst-date";
import { TemporaryHolding } from "../_types/temporary-holdings";

// REQ-011(3): 自社品を、品目マスタの品目として在庫へ移す。残りの数量で入庫を作り(入庫の承認の流れを通る)、
// 入庫が確定したら台帳は「在庫へ移行済」になる。品目マスタに無ければ、先に品目マスタに登録する
export function MoveToStockSection({ holding, onMoved }: { holding: TemporaryHolding; onMoved: (message: string) => void }) {
  const [itemId, setItemId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [receivedDate, setReceivedDate] = useState(todayJst());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const confirm = useConfirm();

  // 品目・ロケーションは候補検索で選ぶ(PERF-13・PERF-15)。ロケーションは一時保管の倉庫の中から選ぶ

  const submit = async () => {
    if (!(await confirm(`一時保管[${holding.id}]の残り ${holding.quantity} を、品目[${itemId}]として入庫しますか？`))) return;
    setError("");
    setSaving(true);
    try {
      const data = await apiFetch<{ message?: string }>(
        `/api/temporary-holdings/${encodeURIComponent(holding.id)}/move-to-stock`,
        { method: "POST", json: { itemId, locationId, receivedDate }, defaultErrorMessage: "在庫への移行に失敗しました" },
      );
      onMoved(data.message || "在庫へ移しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "在庫への移行に失敗しました");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border border-slate-200 rounded-lg p-3 space-y-3">
      <p className="font-bold text-slate-800">品目マスタに登録して在庫へ移す</p>
      <p className="text-slate-700">
        残りの数量({holding.quantity})で、同じ倉庫への入庫を作ります。入庫が確定すると「在庫へ移行済」になります。
        品目マスタに無い場合は、先に{" "}
        <a href="/master/products" target="_blank" rel="noreferrer" className="font-bold text-indigo-700 underline hover:text-indigo-900">
          品目マスタ
        </a>{" "}
        に登録してください。
      </p>
      <MessageBanner error={error} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <FormField label="品目" required>
          <ProductSearchSelect
            ariaLabel="品目"
            value={itemId}
            onChange={(row) => setItemId(row?.id ?? "")}
            placeholder="-- 選択(コード・名前で検索)"
            required
          />
        </FormField>
        <FormField label="ロケーション" required>
          <LocationSearchSelect
            ariaLabel="ロケーション"
            warehouseId={holding.warehouseId}
            value={locationId}
            onChange={(row) => setLocationId(row?.id ?? "")}
            placeholder="-- 選択(コード・名前で検索)"
            required
          />
        </FormField>
        <FormField label="入庫日" required>
          <input type="date" className={formFieldInputClass} value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} />
        </FormField>
      </div>
      <div className="flex justify-end">
        <Button variant="success" onClick={() => void submit()} disabled={!itemId || !locationId || !receivedDate || saving}>
          在庫へ移す
        </Button>
      </div>
    </div>
  );
}
