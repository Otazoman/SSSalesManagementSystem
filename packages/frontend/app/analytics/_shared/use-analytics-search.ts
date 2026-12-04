// 分析の画面(受注・発注・仕入・売上)で共通の条件・集計の状態。
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiFetch, apiFetchShared } from "../../_shared/hooks/use-api-fetch";
import { fetchPartnersOfTypes } from "../../_shared/partner-options";
import type { AnalyticsColumn } from "./analytics-columns";
import { analyticsResultCsv, ANALYTICS_CSV_ROW_LIMIT, downloadCsvText } from "./analytics-csv";
import { parseFiscalYearStartMonth, presetPeriod, type SalesPeriod, type SalesPresetKey } from "./period-presets";

export interface AnalyticsNamedOption {
  id: string;
  name: string;
}

/** 集計の応答の共通の形(各画面の応答はこれを満たす) */
export interface AnalyticsResponseShape {
  groupBy: string;
  from: string;
  to: string;
  compare: boolean;
  previousFrom: string | null;
  previousTo: string | null;
  rows: Array<{ key: string | null; name: string }>;
  totals: object;
}

/**
 * 条件(期間・単位・取引先・品目・前年比較)と集計の状態。
 * endpoint は集計の API、partnerTypes は取引先の選択肢に出す区分(受注は CUSTOMER・BOTH、発注・仕入は SUPPLIER・BOTH)。
 */
export function useAnalyticsSearch<Res extends AnalyticsResponseShape>(endpoint: string, partnerTypes: string[]) {
  const partnerTypesKey = partnerTypes.join(",");
  const [fiscalStartMonth, setFiscalStartMonth] = useState(4);
  const [period, setPeriod] = useState<SalesPeriod>(() => presetPeriod("thisFiscalYear", 4));
  // 利用者が期間を触った後は、会社設定の読み込みで期間を上書きしない
  const periodEditedRef = useRef(false);
  const [groupBy, setGroupBy] = useState("month");
  const [partnerId, setPartnerId] = useState("");
  const [itemId, setItemId] = useState("");
  const [compare, setCompare] = useState(false);
  const [partners, setPartners] = useState<AnalyticsNamedOption[]>([]);
  const [items, setItems] = useState<AnalyticsNamedOption[]>([]);
  const [result, setResult] = useState<Res | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [csvError, setCsvError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    apiFetchShared<{ fiscal_year_start_month?: unknown }>("/api/company-settings")
      .then((settings) => {
        if (cancelled) return;
        const month = parseFiscalYearStartMonth(settings?.fiscal_year_start_month);
        setFiscalStartMonth(month);
        if (!periodEditedRef.current) setPeriod(presetPeriod("thisFiscalYear", month));
      })
      .catch(() => {
        // 会社設定が読めない時は既定の 4 月のまま
      });
    fetchPartnersOfTypes<AnalyticsNamedOption>(partnerTypesKey.split(","))
      .then((list) => !cancelled && setPartners(list))
      .catch(() => !cancelled && setPartners([]));
    apiFetch<AnalyticsNamedOption[]>("/api/products")
      .then((list) => !cancelled && setItems(Array.isArray(list) ? list : []))
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, [partnerTypesKey]);

  const applyPreset = (key: SalesPresetKey) => {
    setPeriod(presetPeriod(key, fiscalStartMonth));
    periodEditedRef.current = true;
  };

  const changePeriod = (patch: Partial<SalesPeriod>) => {
    setPeriod((p) => ({ ...p, ...patch }));
    periodEditedRef.current = true;
  };

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    setError(undefined);
    setCsvError(undefined);
    if (!period.from || !period.to) {
      setError("期間(開始日・終了日)を指定してください");
      return;
    }
    if (period.from > period.to) {
      setError("開始日は終了日以前にしてください");
      return;
    }
    const params = new URLSearchParams({ from: period.from, to: period.to, groupBy, compare: String(compare) });
    if (partnerId) params.set("partnerId", partnerId);
    if (itemId) params.set("itemId", itemId);
    setLoading(true);
    try {
      const data = await apiFetch<Res>(`${endpoint}?${params.toString()}`, { defaultErrorMessage: "集計に失敗しました" });
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "集計に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  /** 条件を初期値(今年度・月別・取引先と品目は全部・前年と比べない)に戻し、結果と表示中のエラーを消す */
  const clearConditions = () => {
    setPeriod(presetPeriod("thisFiscalYear", fiscalStartMonth));
    periodEditedRef.current = true;
    setGroupBy("month");
    setPartnerId("");
    setItemId("");
    setCompare(false);
    setResult(null);
    setError(undefined);
    setCsvError(undefined);
  };

  /** 表示中の結果を CSV にする(行数の上限を超える時は、ダウンロードせずにエラーを出す) */
  const downloadCsv = (
    columnsOf: (compare: boolean) => AnalyticsColumn<Res["totals"]>[],
    groupHeader: string,
    fileBase: string,
  ) => {
    if (!result) return;
    if (result.rows.length > ANALYTICS_CSV_ROW_LIMIT) {
      setCsvError(`件数が多すぎます。条件を絞ってください(上限 ${ANALYTICS_CSV_ROW_LIMIT.toLocaleString("ja-JP")} 行)`);
      return;
    }
    const text = analyticsResultCsv({
      groupHeader,
      columns: columnsOf(result.compare),
      rows: result.rows as Array<Res["totals"] & { key: string | null; name: string }>,
      totals: result.totals as Res["totals"],
    });
    downloadCsvText(text, `${fileBase}_${result.groupBy}_${result.from}_${result.to}.csv`);
  };

  return {
    period,
    changePeriod,
    applyPreset,
    groupBy,
    setGroupBy,
    partnerId,
    setPartnerId,
    itemId,
    setItemId,
    compare,
    setCompare,
    partners,
    items,
    result,
    loading,
    error,
    csvError,
    setCsvError,
    search,
    clearConditions,
    downloadCsv,
  };
}
