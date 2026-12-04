import type { FormEvent } from "react";
import { Button } from "../../_shared/ui/Button";
import { FormActions } from "../../_shared/ui/FormActions";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { ChartVisibilityToggle } from "./ChartVisibilityToggle";
import { SALES_PRESET_LABELS, type SalesPeriod, type SalesPresetKey } from "./period-presets";
import type { AnalyticsNamedOption } from "./use-analytics-search";

const PRESET_KEYS: SalesPresetKey[] = ["thisFiscalYear", "previousFiscalYear", "thisMonth", "previousMonth"];
const INPUT = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
const LABEL = "mb-1 block text-xs font-bold text-slate-800";

interface AnalyticsConditionFormProps {
  period: SalesPeriod;
  onPreset: (key: SalesPresetKey) => void;
  onPeriodChange: (patch: Partial<SalesPeriod>) => void;
  groupBy: string;
  groupByOptions: Array<{ value: string; label: string }>;
  onGroupByChange: (value: string) => void;
  partnerId: string;
  partners: AnalyticsNamedOption[];
  onPartnerChange: (id: string) => void;
  itemId: string;
  items: AnalyticsNamedOption[];
  onItemChange: (id: string) => void;
  compare: boolean;
  onCompareChange: (checked: boolean) => void;
  loading: boolean;
  onSubmit: (event?: FormEvent) => void;
  onClear: () => void;
  canCsv: boolean;
  onCsv: () => void;
  /** 画面に出すメッセージ(入力のエラー・CSV のエラー) */
  message?: string;
  /** 倉庫の条件(入荷・出荷の画面だけ渡す。省略時は出さない) */
  warehouse?: {
    value: string;
    options: AnalyticsNamedOption[];
    onChange: (id: string) => void;
  };
  /** 区分の条件(all・partner・transfer。入荷・出荷の画面だけ渡す。省略時は出さない) */
  movementType?: {
    value: string;
    options: Array<{ value: string; label: string }>;
    onChange: (value: string) => void;
  };
}

/** 分析の条件の入力欄(期間・単位・取引先・品目・前年比較)と、集計・条件をクリア・CSV のボタン */
export function AnalyticsConditionForm(props: AnalyticsConditionFormProps) {
  const { period, groupBy, partnerId, itemId, compare, loading, canCsv } = props;
  return (
    <form onSubmit={props.onSubmit} className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <div>
        <p className="mb-2 text-xs font-bold text-slate-800">期間(日付)</p>
        <div className="flex flex-wrap gap-2">
          {PRESET_KEYS.map((key) => (
            <Button key={key} variant="secondary" size="sm" onClick={() => props.onPreset(key)}>
              {SALES_PRESET_LABELS[key]}
            </Button>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label>
            <span className={LABEL}>開始日</span>
            <input
              type="date"
              aria-label="開始日"
              className={INPUT}
              value={period.from}
              onChange={(e) => props.onPeriodChange({ from: e.target.value })}
            />
          </label>
          <label>
            <span className={LABEL}>終了日</span>
            <input
              type="date"
              aria-label="終了日"
              className={INPUT}
              value={period.to}
              onChange={(e) => props.onPeriodChange({ to: e.target.value })}
            />
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label>
          <span className={LABEL}>集計の単位</span>
          <select className={INPUT} value={groupBy} onChange={(e) => props.onGroupByChange(e.target.value)}>
            {props.groupByOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={LABEL}>取引先(任意)</span>
          <select className={INPUT} value={partnerId} onChange={(e) => props.onPartnerChange(e.target.value)}>
            <option value="">すべての取引先</option>
            {props.partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={LABEL}>品目(任意)</span>
          <select className={INPUT} value={itemId} onChange={(e) => props.onItemChange(e.target.value)}>
            <option value="">すべての品目</option>
            {props.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        {props.warehouse && (
          <label>
            <span className={LABEL}>倉庫(任意)</span>
            <select
              className={INPUT}
              value={props.warehouse.value}
              onChange={(e) => props.warehouse?.onChange(e.target.value)}
            >
              <option value="">すべての倉庫</option>
              {props.warehouse.options.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {props.movementType && (
          <label>
            <span className={LABEL}>区分</span>
            <select
              className={INPUT}
              value={props.movementType.value}
              onChange={(e) => props.movementType?.onChange(e.target.value)}
            >
              {props.movementType.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex items-center gap-2 self-end pb-2 text-sm font-bold text-slate-800">
          <input
            type="checkbox"
            className="h-4 w-4 accent-slate-900"
            checked={compare}
            onChange={(e) => props.onCompareChange(e.target.checked)}
          />
          前年と比べる
        </label>
        <ChartVisibilityToggle />
      </div>

      <FormActions
        mode="create"
        submitLabel="集計"
        loading={loading}
        extra={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={props.onClear}>
              条件をクリア
            </Button>
            <Button variant="secondary" onClick={props.onCsv} disabled={!canCsv}>
              CSV ダウンロード
            </Button>
          </div>
        }
      />
      <MessageBanner error={props.message} />
    </form>
  );
}
