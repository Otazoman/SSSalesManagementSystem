import { Button } from "../../../_shared/ui/Button";
import { DataTable } from "../../../_shared/ui/DataTable";
import { ApplicantDepartmentSelect } from "../../../_shared/ui/ApplicantDepartmentSelect";
import { ManualProductPicker } from "./ManualProductPicker";
import { useProductNames } from "../../../_shared/hooks/use-master-names";
import { PartnerSearchSelect } from "../../../_shared/ui/PartnerSearchSelect";
import { inputClass } from "./receipt-instruction-panel-shared";
import type { ReceiptInstructionPanelState } from "../_hooks/useReceiptInstructionPanelState";

export function ReceiptInstructionForm({
  editTarget,
  setEditTarget,
  form,
  canSubmitForm,
  isReceivingInstructionWfEnabled,
  departments,
}: Pick<
  ReceiptInstructionPanelState,
  | "editTarget"
  | "setEditTarget"
  | "form"
  | "canSubmitForm"
  | "isReceivingInstructionWfEnabled"
  | "departments"
>) {
  // 明細の品目名は品目の id から表示時に引く(復元した明細は名前を持たないため)
  const lineItemName = useProductNames(form.lines.map((l) => l.itemId));

  return (
    <div className="bg-white p-4 rounded-lg border border-slate-200 space-y-4">
      {editTarget && (
        <div className="flex items-center justify-between bg-amber-50 border border-amber-300 rounded-lg px-4 py-2.5">
          <p className="text-sm font-bold text-amber-800">
            ✏️ 入荷指示[{editTarget.headerId}
            ]を修正して再申請します(差戻し内容を書き換えます)
          </p>
          <button
            type="button"
            onClick={() => setEditTarget(null)}
            className="text-xs font-bold text-amber-700 hover:text-amber-900 cursor-pointer underline"
          >
            編集をキャンセル
          </button>
        </div>
      )}

      <h3 className="text-sm font-bold text-slate-800">
        📦 入荷指示の新規登録
      </h3>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {!editTarget && (
          <div>
            <label className="text-sm text-slate-700 block mb-1">
              管理番号(任意・未入力なら自動採番)
            </label>
            <input
              type="text"
              value={form.customId}
              onChange={(e) => form.setCustomId(e.target.value)}
              placeholder={`例: RI-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, "0")}${String(new Date().getDate()).padStart(2, "0")}-1234`}
              className={inputClass}
            />
          </div>
        )}
        <div>
          <label htmlFor="receipt-instruction-partner" className="text-sm text-slate-700 block mb-1">
            {/* BUG-071: 発注から作った入荷指示は、仕入先を発注の仕入先に固定する */}
            {form.orderId ? `仕入先(発注 ${form.orderId} の仕入先)` : "仕入先"}
          </label>
          {/* 仕入先は候補検索で選ぶ(PERF-13)。有効な仕入先・仕入先と両方の取引先だけを候補にする */}
          <PartnerSearchSelect
            id="receipt-instruction-partner"
            value={form.partnerId}
            onChange={(row) => form.setPartnerId(row?.id ?? "")}
            types={["SUPPLIER", "BOTH"]}
            statuses={["active"]}
            disabled={!!form.orderId}
            placeholder="選択してください(コード・名前で検索)"
          />
        </div>
        <div>
          <label className="text-sm text-slate-700 block mb-1">
            倉庫
          </label>
          <select
            value={form.warehouseId}
            onChange={(e) => form.setWarehouseId(e.target.value)}
            className={`${inputClass} cursor-pointer`}
          >
            <option value="">選択してください</option>
            {form.warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.id} ({w.name}){w.warehouseType === "EXTERNAL" ? "・外部" : "・自社"}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-sm text-slate-700 block mb-1">
            入荷予定日
          </label>
          <input
            type="date"
            value={form.instructedReceiveDate}
            onChange={(e) => form.setInstructedReceiveDate(e.target.value)}
            className={inputClass}
          />
        </div>
      </div>

      <div>
        <label className="text-sm text-slate-700 block mb-1">
          備考(指示書全体・任意)
        </label>
        <textarea
          value={form.memo}
          onChange={(e) => form.setMemo(e.target.value)}
          rows={2}
          className={inputClass}
        />
      </div>

      <ManualProductPicker onSelect={(p) => form.setSelectedProduct(p)} />

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end bg-slate-50 p-3 rounded-lg border border-slate-200">
        <div className="text-sm">
          <p className="text-slate-700">選択中品目</p>
          <p className="font-bold text-slate-900 text-base">
            {form.selectedProduct
              ? `${form.selectedProduct.id} (${form.selectedProduct.name})`
              : "未選択"}
          </p>
        </div>
        <div>
          <label className="text-sm text-slate-700 block mb-1">
            ロット番号(任意)
          </label>
          <input
            type="text"
            value={form.lotNumber}
            onChange={(e) => form.setLotNumber(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label className="text-sm text-slate-700 block mb-1">数量</label>
          <input
            type="number" step="any"
            value={form.quantity}
            onChange={(e) => form.setQuantity(e.target.value)}
            className="w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900 font-bold"
          />
        </div>
        <div>
          <label className="text-sm text-slate-700 block mb-1">
            備考(明細・任意)
          </label>
          <input
            type="text"
            value={form.lineMemo}
            onChange={(e) => form.setLineMemo(e.target.value)}
            className={inputClass}
          />
        </div>
        <Button className="h-fit" onClick={form.addLine}>
          ＋ 明細に追加
        </Button>
      </div>

      {form.lines.length > 0 && (
        <DataTable
          columns={[
            { key: "item", label: "品目" },
            { key: "lot", label: "ロット" },
            { key: "quantity", label: "数量", align: "right" },
            { key: "memo", label: "備考" },
            { key: "actions", label: "" },
          ]}
          data={form.lines}
          renderRow={(l) => (
            <tr key={l.key} className="hover:bg-slate-50 text-sm">
              <td className="px-4 py-2 font-semibold">
                {l.itemId} ({l.itemName || lineItemName(l.itemId)})
              </td>
              <td className="px-4 py-2">{l.lotNumber}</td>
              <td className="px-4 py-2 text-right">
                <input
                  type="number" step="any"
                  value={l.instructedQuantity}
                  onChange={(e) =>
                    form.updateLineQuantity(l.key, Number(e.target.value))
                  }
                  className="w-24 text-right text-sm font-bold border border-slate-300 rounded px-2 py-1 bg-white text-slate-900"
                />
              </td>
              <td className="px-4 py-2">
                <input
                  type="text"
                  value={l.memo}
                  onChange={(e) => form.updateLineMemo(l.key, e.target.value)}
                  className="w-full text-sm border border-slate-300 rounded px-2 py-1 bg-white text-slate-900"
                />
              </td>
              <td className="px-4 py-2 text-right">
                <button
                  type="button"
                  onClick={() => form.removeLine(l.key)}
                  className="text-red-600 hover:text-red-800 cursor-pointer text-sm font-bold"
                >
                  削除
                </button>
              </td>
            </tr>
          )}
        />
      )}

      {isReceivingInstructionWfEnabled && (
        <ApplicantDepartmentSelect
          departments={departments}
          value={form.applicantDepartmentSurrogateId}
          onChange={form.setApplicantDepartmentSurrogateId}
        />
      )}

      <button
        type="button"
        onClick={() => void form.submit()}
        disabled={form.submitting || form.lines.length === 0 || !canSubmitForm}
        className={`w-full text-base text-white px-4 py-3 rounded font-bold disabled:bg-slate-300 disabled:cursor-not-allowed ${
          form.submitting || form.lines.length === 0 || !canSubmitForm
            ? ""
            : isReceivingInstructionWfEnabled
              ? "bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 cursor-pointer"
              : "bg-sky-700 hover:bg-sky-800 cursor-pointer"
        }`}
      >
        {form.submitting
          ? editTarget
            ? "⏳ 再申請を送信中..."
            : isReceivingInstructionWfEnabled
              ? "⏳ 承認申請を送信中..."
              : "処理中..."
          : editTarget
            ? `✏️ 修正して再申請する(${form.lines.length}件)`
            : isReceivingInstructionWfEnabled
              ? `✨ 入荷指示の承認を申請する(${form.lines.length}件)`
              : `入荷指示を発行(${form.lines.length}件)`}
      </button>
      {!canSubmitForm && (
        <p className="text-xs font-bold text-slate-700">
          {editTarget ? "入荷指示を変更する権限が無いため、修正して再申請できません。" : "入荷指示を登録する権限が無いため、発行できません。"}
        </p>
      )}
    </div>
  );
}
