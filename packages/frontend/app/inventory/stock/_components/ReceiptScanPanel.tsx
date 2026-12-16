"use client";

import { useState } from "react";
import { Button } from "../../../_shared/ui/Button";
import {
  ReceiptEditTarget,
  useStockReceiptForm,
} from "../_hooks/useStockReceiptForm";
import { usePagePermissions } from "../../../_shared/app/use-page-permission";
import { BarcodeScanner } from "./BarcodeScanner";
import { ManualLocationPicker } from "./ManualLocationPicker";
import { ManualProductPicker } from "./ManualProductPicker";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { MasterLoadErrorNotice } from "../../../_shared/ui/MasterLoadErrorNotice";
import { DataTable } from "../../../_shared/ui/DataTable";
import { ApplicantDepartmentSelect } from "../../../_shared/ui/ApplicantDepartmentSelect";
import { DocumentSelectField } from "../../../_shared/ui/DocumentSelectField";
import { PurchaseOrderPickerModal } from "./PurchaseOrderPickerModal";
import { ReceiptInstructionPickerModal } from "./ReceiptInstructionPickerModal";
import { PartnerSearchSelect } from "../../../_shared/ui/PartnerSearchSelect";
import { useProductScanLookup } from "../../_data/use-product-scan-lookup";
import { useProductNames } from "../../../_shared/hooks/use-master-names";

interface ReceiptScanPanelProps {
  onSuccess: (message: string) => void;
  editTarget?: ReceiptEditTarget | null;
  onCancelEdit?: () => void;
  // Item6 Phase6-4: /inventory/instructions(外部倉庫実績入力)から使う場合は"EXTERNAL"を渡す
  warehouseType?: "INTERNAL" | "EXTERNAL";
}

type ScanTarget = "location" | "product";

export function ReceiptScanPanel({
  onSuccess,
  editTarget,
  onCancelEdit,
  warehouseType = "INTERNAL",
}: ReceiptScanPanelProps) {
  // TSK-020: 新規の登録は登録の権限、差戻しの修正(PUT)は更新の権限で確かめる(サーバーと同じ)
  const { isReceivingWfEnabled, departments, canCreate, canUpdate } = usePagePermissions();
  const canSubmitForm = editTarget ? canUpdate : canCreate;
  const form = useStockReceiptForm(
    onSuccess,
    editTarget,
    warehouseType,
    departments,
  );
  const [scanTarget, setScanTarget] = useState<ScanTarget>("location");
  const [scanMessage, setScanMessage] = useState("");
  // 品目のスキャンは backend で1件引く(PERF-13)。照合の途中に読んだ同じコードは捨てる
  const lookupProductByScanCode = useProductScanLookup();
  // BUG-162: 消込対象の入荷指示・発注を一覧から選ぶモーダル(開いている方)
  const [documentPicker, setDocumentPicker] = useState<"receiptInstruction" | "order" | null>(null);

  const handleDetect = (text: string) => {
    if (scanTarget === "location") {
      // ロケーションは読んだ時に id で1件読む(全件は読まない。PERF-15)
      void form.findLocationById(text.trim()).then(
        (loc) => {
          if (loc) {
            form.setSelectedLocation(loc);
            form.setError("");
            setScanMessage(`✅ ロケーションを読み取りました: ${loc.id} (${loc.name})`);
          } else {
            setScanMessage("");
            form.setError(`ロケーションコード「${text}」に該当するロケーションが見つかりません`);
          }
        },
        () => {
          setScanMessage("");
          form.setError("ロケーションの読み取り照合に失敗しました");
        },
      );
    } else {
      lookupProductByScanCode(
        text,
        (product) => {
          if (product) {
            form.setSelectedProduct(product);
            form.setError("");
            setScanMessage(
              `✅ 品目を読み取りました: ${product.id} (${product.name})`,
            );
          } else {
            setScanMessage("");
            form.setError(`バーコード「${text}」に該当する品目が見つかりません`);
          }
        },
        (message) => {
          setScanMessage("");
          form.setError(message);
        },
      );
    }
  };

  // 明細の品目名は品目の id から表示時に引く(復元した明細は名前を持たないため)
  const lineItemName = useProductNames(form.lines.map((l) => l.itemId));

  return (
    <div className="space-y-4">
      {editTarget && (
        <div className="flex items-center justify-between bg-amber-50 border border-amber-300 rounded-lg px-4 py-2.5">
          <p className="text-sm font-bold text-amber-800">
            ✏️ 入庫[{editTarget.headerId}
            ]を修正して再申請します(差戻し内容を書き換えます)
          </p>
          <button
            type="button"
            onClick={onCancelEdit}
            className="text-xs font-bold text-amber-700 hover:text-amber-900 cursor-pointer underline"
          >
            編集をキャンセル
          </button>
        </div>
      )}

      <MessageBanner message={scanMessage} error={form.error} />
      <MasterLoadErrorNotice failures={form.masterLoadFailures} />

      <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-2">
        <DocumentSelectField
          label="消込対象の入荷指示(任意・指定すると指示の充足状況を更新します)"
          selected={form.receiptInstructionRow}
          onPick={() => setDocumentPicker("receiptInstruction")}
          onClear={() => form.setReceiptInstructionId("")}
        />
        {form.receiptInstructionId && form.instructionItems.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs text-slate-700">
              指示の明細をクリックすると、品目・ロット・数量を入力欄へ反映します(ロケーションは別途選択してください)
            </p>
            <div className="flex flex-wrap gap-2">
              {form.instructionItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => form.applyInstructionItem(item)}
                  className="text-xs border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-700 px-2.5 py-1.5 rounded font-bold cursor-pointer"
                >
                  {item.itemId} / {item.lotNumber} / {item.instructedQuantity}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-2">
        <DocumentSelectField
          label="発注から選ぶ(任意・指定すると発注明細の残数量を消込します)"
          selected={form.orderRow}
          onPick={() => setDocumentPicker("order")}
          onClear={() => form.setOrderId("")}
        />
        {form.orderId && form.orderItems.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs text-slate-700">
              発注の明細(残数量のある品目のみ)をクリックすると、品目・数量を入力欄へ反映します(ロケーションは別途選択してください)
            </p>
            <div className="flex flex-wrap gap-2">
              {form.orderItems.map((item) => (
                <button
                  key={item.orderItemId}
                  type="button"
                  onClick={() => form.applyOrderItem(item)}
                  className="text-xs border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-700 px-2.5 py-1.5 rounded font-bold cursor-pointer"
                >
                  {item.itemName || item.itemId} / 残{item.remainingQuantity}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-3">
        {/* BUG-070: 仕入先は倉庫種別を問わず入力できる。発注を選んだ場合は発注の仕入先に固定する */}
        <div>
          <label htmlFor="receipt-partner" className="text-sm text-slate-700 block mb-1">
            {form.orderId
              ? "仕入先(選んだ発注の仕入先が設定されます)"
              : "仕入先(任意・発注を選ぶと発注の仕入先が設定されます)"}
          </label>
          {/* 仕入先は候補検索で選ぶ(PERF-13)。有効な仕入先・仕入先と両方の取引先だけを候補にする */}
          <PartnerSearchSelect
            id="receipt-partner"
            value={form.partnerId}
            onChange={(row) => form.setPartnerId(row?.id ?? "")}
            types={["SUPPLIER", "BOTH"]}
            statuses={["active"]}
            disabled={!!form.orderId}
            placeholder="指定しない(コード・名前で検索)"
          />
        </div>

        {/* 新規要望(2026-09-23): 倉庫間移動。仕入先の代わりに移動元倉庫を選べる(排他)。
            BUG-078: 発注を選んだ場合は仕入先からの入荷のため、移動元倉庫は選べない */}
        <div>
          <label className="text-sm text-slate-700 block mb-1">
            {form.orderId
              ? "移動元倉庫(発注を選んでいるため指定できません)"
              : "移動元倉庫(任意・倉庫間移動の場合。仕入先とは同時に指定できません)"}
          </label>
          <select
            value={form.sourceWarehouseId}
            onChange={(e) => form.setSourceWarehouseId(e.target.value)}
            disabled={!!form.orderId}
            className="w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900 font-bold disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <option value="">指定しない</option>
            {form.allWarehouses.map((w) => (
              <option key={w.id} value={w.id}>
                [{w.id}] {w.name}({w.warehouseType === "EXTERNAL" ? "外部" : "自社"})
              </option>
            ))}
          </select>
        </div>
      </div>

      {warehouseType === "INTERNAL" && (
        <>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setScanTarget("location");
                setScanMessage("");
              }}
              className={`text-sm px-4 py-2 rounded font-bold cursor-pointer border ${
                scanTarget === "location"
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : "bg-white text-slate-800 border-slate-300"
              }`}
            >
              ① ロケーションをスキャン
            </button>
            <button
              type="button"
              onClick={() => {
                setScanTarget("product");
                setScanMessage("");
              }}
              className={`text-sm px-4 py-2 rounded font-bold cursor-pointer border ${
                scanTarget === "product"
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : "bg-white text-slate-800 border-slate-300"
              }`}
            >
              ② 品目バーコードをスキャン
            </button>
          </div>

          <BarcodeScanner
            key={scanTarget}
            label={
              scanTarget === "location"
                ? "ロケーションQRスキャン"
                : "品目バーコードスキャン"
            }
            onDetect={handleDetect}
            resultMessage={scanMessage}
            resultError={form.error}
          />
        </>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <ManualLocationPicker
          warehouses={form.warehouses}
          onSelect={(l) => form.setSelectedLocation(l)}
        />
        <ManualProductPicker onSelect={(p) => form.setSelectedProduct(p)} />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end bg-slate-50 p-3 rounded-lg border border-slate-200">
        <div className="text-sm">
          <p className="text-slate-700">選択中ロケーション</p>
          <p className="font-bold text-slate-900 text-base">
            {form.selectedLocation
              ? `${form.selectedLocation.id} (${form.selectedLocation.name})`
              : "未選択"}
          </p>
        </div>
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
            className="w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900"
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
          <label className="text-sm text-slate-700 block mb-1">検品結果</label>
          <select
            value={form.inspectionStatus}
            onChange={(e) => form.setInspectionStatus(e.target.value)}
            className="w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900 cursor-pointer"
          >
            <option value="PASSED">🟢 良品</option>
            <option value="DAMAGED">🔴 破損</option>
            <option value="QUARANTINE">🟡 検品待ち</option>
          </select>
        </div>
        <div className="col-span-2 md:col-span-4">
          <label className="text-sm text-slate-700 block mb-1">
            検品メモ(任意)
          </label>
          <input
            type="text"
            value={form.inspectionMemo}
            onChange={(e) => form.setInspectionMemo(e.target.value)}
            placeholder="例: 外装に凹みあり"
            className="w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900"
          />
        </div>
      </div>

      <Button onClick={form.addLine}>＋ 明細に追加</Button>

      {form.lines.length > 0 && (
        <DataTable
          columns={[
            { key: "location", label: "ロケーション" },
            { key: "item", label: "品目" },
            { key: "lot", label: "ロット" },
            { key: "inspection", label: "検品結果" },
            { key: "quantity", label: "数量", align: "right" },
            { key: "actions", label: "" },
          ]}
          data={form.lines}
          renderRow={(l) => (
            <tr key={l.key} className="hover:bg-slate-50 text-sm">
              <td className="px-4 py-2 font-semibold">
                {l.locationId} ({l.locationName})
              </td>
              <td className="px-4 py-2 font-semibold">
                {l.itemId} ({l.itemName || lineItemName(l.itemId)})
              </td>
              <td className="px-4 py-2">{l.lotNumber}</td>
              <td className="px-4 py-2">
                {l.inspectionStatus === "DAMAGED"
                  ? "🔴 破損"
                  : l.inspectionStatus === "QUARANTINE"
                    ? "🟡 検品待ち"
                    : "🟢 良品"}
              </td>
              <td className="px-4 py-2 text-right">
                <input
                  type="number" step="any"
                  value={l.quantity}
                  onChange={(e) =>
                    form.updateLineQuantity(l.key, Number(e.target.value))
                  }
                  className="w-24 text-right text-sm font-bold border border-slate-300 rounded px-2 py-1 bg-white text-slate-900"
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

      {isReceivingWfEnabled && (
        <ApplicantDepartmentSelect
          departments={departments}
          value={form.applicantDepartmentSurrogateId}
          onChange={form.setApplicantDepartmentSurrogateId}
        />
      )}

      <button
        type="button"
        onClick={form.submit}
        disabled={form.submitting || form.lines.length === 0 || !canSubmitForm}
        className={`w-full text-base text-white px-4 py-3 rounded font-bold disabled:bg-slate-300 disabled:cursor-not-allowed ${
          form.submitting || form.lines.length === 0 || !canSubmitForm
            ? ""
            : isReceivingWfEnabled
              ? "bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 cursor-pointer"
              : "bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
        }`}
      >
        {form.submitting
          ? editTarget
            ? "⏳ 再申請を送信中..."
            : isReceivingWfEnabled
              ? "⏳ 承認申請を送信中..."
              : "処理中..."
          : editTarget
            ? `✏️ 修正して再申請する(${form.lines.length}件)`
            : isReceivingWfEnabled
              ? `✨ 入庫の承認を申請する(${form.lines.length}件)`
              : `入庫確定(${form.lines.length}件)`}
      </button>
      {!canSubmitForm && (
        <p className="text-xs font-bold text-slate-700">
          {editTarget ? "入庫を変更する権限が無いため、修正して再申請できません。" : "入庫を登録する権限が無いため、登録できません。"}
        </p>
      )}

      {documentPicker === "receiptInstruction" && (
        <ReceiptInstructionPickerModal
          onClose={() => setDocumentPicker(null)}
          onSelect={(instructionId) => {
            form.setReceiptInstructionId(instructionId);
            setDocumentPicker(null);
          }}
          validate={(instruction) =>
            warehouseType === "EXTERNAL" &&
            form.selectedLocation &&
            instruction.warehouseId !== form.selectedLocation.warehouseId
              ? "選んだロケーションの倉庫の入荷指示ではありません"
              : null
          }
        />
      )}
      {documentPicker === "order" && (
        <PurchaseOrderPickerModal
          onClose={() => setDocumentPicker(null)}
          onSelect={(orderId) => {
            form.setOrderId(orderId);
            setDocumentPicker(null);
          }}
        />
      )}
    </div>
  );
}
