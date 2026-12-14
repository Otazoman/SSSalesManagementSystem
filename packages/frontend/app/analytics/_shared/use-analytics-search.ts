// 分析の画面(受注・発注・仕入・売上)で共通の条件・集計の状態。
import { useEffect, useRef, useState, type FormEvent } from "react";
import useSWR from "swr";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { useCompanySettingsData } from "../../_shared/data/use-company-settings-data";
import { MASTER_SWR_OPTIONS } from "../../_shared/data/swr-presets";
import { fetchPartnersOfTypes } from "../../_shared/partner-options";
import type { AnalyticsColumn } from "./analytics-columns";
import { analyticsResultCsv, ANALYTICS_CSV_ROW_LIMIT, downloadCsvText } from "./analytics-csv";
import { parseFiscalYearStartMonth, presetPeriod, type SalesPeriod, type SalesPresetKey } from "./period-presets";
import { useAnalyticsQuery } from "./use-analytics-query";

export interface AnalyticsNamedOption {
  id: string;
  name: string;
}

const NO_OPTIONS: AnalyticsNamedOption[] = [];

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

/** 画面ごとに足す条件(入荷・出荷の倉庫と区分)。省略した条件は使わない(既存の画面は何も足さない) */
export interface AnalyticsSearchOptions {
  /** 倉庫の条件を使う(倉庫の選択肢を読み、warehouseId を送る) */
  warehouse?: boolean;
  /** 区分(movementType: all・partner・transfer)の条件を使う */
  movementType?: boolean;
}

/**
 * 条件(期間・単位・取引先・品目・前年比較・options で足す倉庫と区分)と集計の状態。
 * endpoint は集計の API、partnerTypes は取引先の選択肢に出す区分(受注は CUSTOMER・BOTH、発注・仕入は SUPPLIER・BOTH)。
 */
export function useAnalyticsSearch<Res extends AnalyticsResponseShape>(
  endpoint: string,
  partnerTypes: string[],
  options: AnalyticsSearchOptions = {},
) {
  const partnerTypesKey = partnerTypes.join(",");
  const warehouseEnabled = options.warehouse === true;
  const movementTypeEnabled = options.movementType === true;
  const [fiscalStartMonth, setFiscalStartMonth] = useState(4);
  const [period, setPeriod] = useState<SalesPeriod>(() => presetPeriod("thisFiscalYear", 4));
  // 利用者が期間を触った後は、会社設定の読み込みで期間を上書きしない
  const periodEditedRef = useRef(false);
  const [groupBy, setGroupBy] = useState("month");
  const [partnerId, setPartnerId] = useState("");
  const [itemId, setItemId] = useState("");
  const [compare, setCompare] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [movementType, setMovementType] = useState("all");
  // 入力の検査の失敗(期間が空・逆転)。集計の読み込みの失敗とは別に持ち、表示は検査の失敗を優先する
  const [validationError, setValidationError] = useState<string | undefined>();
  const [csvError, setCsvError] = useState<string | undefined>();
  const query = useAnalyticsQuery<Res>("集計に失敗しました");

  // 年度の開始月と既定の期間は、会社設定を読んだ時に1回だけ反映する(読めない時は既定の 4 月のまま)
  const { settings: companySettings } = useCompanySettingsData();
  const fiscalInitRef = useRef(false);
  useEffect(() => {
    if (fiscalInitRef.current || !companySettings) return;
    fiscalInitRef.current = true;
    const month = parseFiscalYearStartMonth(companySettings.fiscal_year_start_month);
    setFiscalStartMonth(month);
    if (!periodEditedRef.current) setPeriod(presetPeriod("thisFiscalYear", month));
  }, [companySettings]);

  // 取引先・品目・倉庫の選択肢(マスタ。読めなかった時は空の一覧にする)
  const partnerTypeList = partnerTypesKey.split(",");
  const { data: partnersData, error: partnersError } = useSWR<AnalyticsNamedOption[]>(
    `/api/partners?${partnerTypeList.map((t) => `type=${t}`).join("&")}`,
    () => fetchPartnersOfTypes<AnalyticsNamedOption>(partnerTypeList),
    MASTER_SWR_OPTIONS,
  );
  const partners = partnersError ? NO_OPTIONS : (partnersData ?? NO_OPTIONS);
  const { data: itemsData, error: itemsError } = useSWR<AnalyticsNamedOption[]>(
    "/api/products",
    (url: string) => apiFetch<AnalyticsNamedOption[]>(url),
    MASTER_SWR_OPTIONS,
  );
  const items = !itemsError && Array.isArray(itemsData) ? itemsData : NO_OPTIONS;
  // 過去の伝票も絞れるように、無効になった倉庫も選択肢に出す
  const { data: warehousesData, error: warehousesError } = useSWR<AnalyticsNamedOption[]>(
    warehouseEnabled ? "/api/warehouses?status=all" : null,
    (url: string) => apiFetch<AnalyticsNamedOption[]>(url),
    MASTER_SWR_OPTIONS,
  );
  const warehouses = !warehousesError && Array.isArray(warehousesData) ? warehousesData : NO_OPTIONS;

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
    setValidationError(undefined);
    setCsvError(undefined);
    if (!period.from || !period.to) {
      setValidationError("期間(開始日・終了日)を指定してください");
      return;
    }
    if (period.from > period.to) {
      setValidationError("開始日は終了日以前にしてください");
      return;
    }
    const params = new URLSearchParams({ from: period.from, to: period.to, groupBy, compare: String(compare) });
    if (partnerId) params.set("partnerId", partnerId);
    if (itemId) params.set("itemId", itemId);
    if (warehouseEnabled && warehouseId) params.set("warehouseId", warehouseId);
    if (movementTypeEnabled) params.set("movementType", movementType);
    query.run(`${endpoint}?${params.toString()}`);
  };

  /** 条件を初期値(今年度・月別・取引先と品目は全部・前年と比べない)に戻し、結果と表示中のエラーを消す */
  const clearConditions = () => {
    setPeriod(presetPeriod("thisFiscalYear", fiscalStartMonth));
    periodEditedRef.current = true;
    setGroupBy("month");
    setPartnerId("");
    setItemId("");
    setCompare(false);
    setWarehouseId("");
    setMovementType("all");
    query.reset();
    setValidationError(undefined);
    setCsvError(undefined);
  };

  /** 表示中の結果を CSV にする(行数の上限を超える時は、ダウンロードせずにエラーを出す)。2列目の見出しは、表示中の結果の集計の単位の名前 */
  const downloadCsv = (
    columnsOf: (compare: boolean) => AnalyticsColumn<Res["totals"]>[],
    groupLabels: Record<string, string>,
    fileBase: string,
  ) => {
    const result = query.result;
    if (!result) return;
    if (result.rows.length > ANALYTICS_CSV_ROW_LIMIT) {
      setCsvError(`件数が多すぎます。条件を絞ってください(上限 ${ANALYTICS_CSV_ROW_LIMIT.toLocaleString("ja-JP")} 行)`);
      return;
    }
    const text = analyticsResultCsv({
      groupHeader: groupLabels[result.groupBy],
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
    warehouseId,
    setWarehouseId,
    warehouses,
    movementType,
    setMovementType,
    partners,
    items,
    result: query.result,
    loading: query.loading,
    error: validationError ?? (query.error || undefined),
    csvError,
    setCsvError,
    search,
    clearConditions,
    downloadCsv,
  };
}
