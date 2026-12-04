import type { ExtractDocumentType } from "shared/analytics/extract";
import { Button } from "../../../_shared/ui/Button";
import { FormActions } from "../../../_shared/ui/FormActions";
import { changeExtractType, EXTRACT_TYPE_OPTIONS, statusOptionsOf, type ExtractForm } from "../_lib/extract-query";

export interface ExtractPartnerOption {
  id: string;
  name: string;
}

export interface ExtractItemOption {
  id: string;
  name: string;
}

interface ExtractSearchFormProps {
  form: ExtractForm;
  onChange: (next: ExtractForm) => void;
  partners: ExtractPartnerOption[];
  items: ExtractItemOption[];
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
export function ExtractSearchForm({
  form,
  onChange,
  partners,
  items,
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
          <select
            id="extract-partner"
            className={INPUT_CLASS}
            value={form.partnerId}
            onChange={(e) => set({ partnerId: e.target.value })}
          >
            <option value="">すべての取引先</option>
            {partners.map((partner) => (
              <option key={partner.id} value={partner.id}>
                [{partner.id}] {partner.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col space-y-1">
          <label htmlFor="extract-item" className={LABEL_CLASS}>
            品目
          </label>
          <select
            id="extract-item"
            className={INPUT_CLASS}
            value={form.itemId}
            onChange={(e) => set({ itemId: e.target.value })}
          >
            <option value="">すべての品目</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                [{item.id}] {item.name}
              </option>
            ))}
          </select>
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
