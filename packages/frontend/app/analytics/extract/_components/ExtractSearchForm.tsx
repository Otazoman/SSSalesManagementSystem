import type { ExtractDocumentType } from "shared/analytics/extract";
import { Button } from "../../../_shared/ui/Button";
import { FormActions } from "../../../_shared/ui/FormActions";
import { PartnerSearchSelect, type PartnerSearchStatus } from "../../../_shared/ui/PartnerSearchSelect";
import { ProductSearchSelect } from "../../../_shared/ui/ProductSearchSelect";
import { changeExtractType, EXTRACT_TYPE_OPTIONS, statusOptionsOf, type ExtractForm } from "../_lib/extract-query";

interface ExtractSearchFormProps {
  form: ExtractForm;
  onChange: (next: ExtractForm) => void;
  busy: boolean;
  /** CSV を出せるか(抽出の結果が 1 件以上あり、その条件のまま)。false の間は CSV ボタンを押せない */
  canDownloadCsv: boolean;
  onExtract: () => void;
  onCsvDownload: () => void;
  onClear: () => void;
}

// 入力欄は文字色・背景を明示する(画面の文字色のルール)
const INPUT_CLASS =
  "w-full border border-slate-300 p-2 text-sm rounded bg-white text-slate-900 focus:border-indigo-600 focus:outline-none placeholder-slate-500";
const LABEL_CLASS = "text-xs font-bold text-slate-800";
// 取引先は全種別・全状態から候補検索で選ぶ(以前の全件の一覧と同じ候補範囲)
const ALL_PARTNER_STATUSES: PartnerSearchStatus[] = ["active", "temporary", "suspended"];
export function ExtractSearchForm({
  form,
  onChange,
  busy,
  canDownloadCsv,
  onExtract,
  onCsvDownload,
  onClear,
}: ExtractSearchFormProps) {
  const set = (patch: Partial<ExtractForm>) => onChange({ ...form, ...patch });
  const statusOptions = statusOptionsOf(form.type);

  return (
    <form
      className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onExtract();
      }}
    >
      <h2 className="text-sm font-bold text-slate-800 border-b pb-2 border-slate-100">🔍 抽出の条件</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <div className="flex flex-col space-y-1">
          <label htmlFor="extract-type" className={LABEL_CLASS}>
            種類
          </label>
          <select
            id="extract-type"
            className={INPUT_CLASS}
            value={form.type}
            onChange={(e) => onChange(changeExtractType(form, e.target.value as ExtractDocumentType))}
          >
            {EXTRACT_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col space-y-1">
          <span className={LABEL_CLASS}>期間(伝票の日付)</span>
          <div className="flex items-center gap-2">
            <input
              aria-label="期間の開始日"
              type="date"
              className={INPUT_CLASS}
              value={form.from}
              onChange={(e) => set({ from: e.target.value })}
            />
            <span className="text-xs text-slate-800">〜</span>
            <input
              aria-label="期間の終了日"
              type="date"
              className={INPUT_CLASS}
              value={form.to}
              onChange={(e) => set({ to: e.target.value })}
            />
          </div>
        </div>

        <div className="flex flex-col space-y-1">
          <label htmlFor="extract-status" className={LABEL_CLASS}>
            状態
          </label>
          <select
            id="extract-status"
            className={INPUT_CLASS}
            value={form.status}
            onChange={(e) => set({ status: e.target.value })}
          >
            <option value="">すべての状態</option>
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col space-y-1">
          <label htmlFor="extract-partner" className={LABEL_CLASS}>
            取引先
          </label>
          {/* 候補は検索で選ぶ(全件を読まない。PERF-13) */}
          <PartnerSearchSelect
            id="extract-partner"
            placeholder="すべての取引先(コード・名前で検索)"
            types="all"
            statuses={ALL_PARTNER_STATUSES}
            value={form.partnerId}
            onChange={(row) => set({ partnerId: row?.id ?? "" })}
          />
        </div>

        <div className="flex flex-col space-y-1">
          <label htmlFor="extract-item" className={LABEL_CLASS}>
            品目
          </label>
          <ProductSearchSelect
            id="extract-item"
            placeholder="すべての品目(コード・名前で検索)"
            status="all"
            value={form.itemId}
            onChange={(row) => set({ itemId: row?.id ?? "" })}
          />
        </div>
      </div>

      <p className="text-xs text-slate-600">
        期間を指定すると件数を絞れます。CSV は 10,000 行までです。品目で絞ると、その品目の明細の行だけを出します。
      </p>

      <FormActions
        mode="create"
        submitLabel="🔎 抽出する"
        loading={busy}
        extra={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={onClear}>
              条件をクリア
            </Button>
            <Button variant="success" size="sm" disabled={busy || !canDownloadCsv} onClick={onCsvDownload}>
              📥 CSVをダウンロード
            </Button>
          </div>
        }
      />
    </form>
  );
}
