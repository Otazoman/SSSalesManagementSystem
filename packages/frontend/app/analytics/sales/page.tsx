"use client";

import {
  SALES_GROUP_BY_LABELS,
  SALES_GROUP_BY_VALUES,
  type SalesAnalyticsResponse,
  type SalesGroupBy,
} from "shared/analytics/sales";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { AnalyticsConditionForm } from "../_shared/AnalyticsConditionForm";
import { useAnalyticsSearch } from "../_shared/use-analytics-search";
import { downloadCsvText } from "../_shared/analytics-csv";
import { SALES_CSV_ROW_LIMIT, salesResultCsv } from "./_lib/sales-csv";
import { SalesResultTable } from "./_components/SalesResultTable";
import { SalesChart } from "./_components/SalesChart";
import { CHART_THEMES } from "../_shared/charts/chart-palette";
import { ItemCategoryGroupNote } from "../_shared/ItemCategoryGroupNote";
import { useChartVisibility } from "../_shared/use-chart-visibility";

const GROUP_BY_OPTIONS = SALES_GROUP_BY_VALUES.map((value) => ({ value, label: SALES_GROUP_BY_LABELS[value] }));

export default function AnalyticsSalesPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();
  const search = useAnalyticsSearch<SalesAnalyticsResponse>("/api/analytics/sales", ["CUSTOMER", "BOTH"]);
  const { result, csvError, setCsvError } = search;
  const { showChart } = useChartVisibility();

  const downloadResultCsv = () => {
    if (!result) return;
    if (result.rows.length > SALES_CSV_ROW_LIMIT) {
      setCsvError(`件数が多すぎます。条件を絞ってください(上限 ${SALES_CSV_ROW_LIMIT.toLocaleString("ja-JP")} 行)`);
      return;
    }
    downloadCsvText(salesResultCsv(result), `sales_analysis_${result.groupBy}_${result.from}_${result.to}.csv`);
  };

  if (permsLoading) return <LoadingGate />;
  if (!canRead) {
    return (
      <AccessDeniedInline
        title="🔒 この画面を閲覧する権限がありません"
        description="管理者にお問い合わせください。"
      />
    );
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="📊 売上・粗利の分析"
        description="期間・条件を指定して、売上・返品・値引・訂正の純額と粗利を集計します。金額は税抜・円です。"
      />

      <AnalyticsConditionForm
        period={search.period}
        onPreset={search.applyPreset}
        onPeriodChange={search.changePeriod}
        groupBy={search.groupBy}
        groupByOptions={GROUP_BY_OPTIONS}
        onGroupByChange={search.setGroupBy}
        partnerId={search.partnerId}
        partnerTypes={search.partnerTypes}
        onPartnerChange={search.setPartnerId}
        itemId={search.itemId}
        onItemChange={search.setItemId}
        compare={search.compare}
        onCompareChange={search.setCompare}
        loading={search.loading}
        onSubmit={search.search}
        onClear={search.clearConditions}
        canCsv={!!result && result.rows.length > 0}
        onCsv={downloadResultCsv}
        message={search.error ?? csvError}
        masterLoadFailures={search.masterLoadFailures}
      />

      {result && (
        <section className="space-y-3">
          <p className="text-xs font-bold text-slate-800">
            {result.from} 〜 {result.to}(集計の単位: {SALES_GROUP_BY_LABELS[result.groupBy as SalesGroupBy]})
            {result.compare && result.previousFrom && result.previousTo
              ? ` / 前年: ${result.previousFrom} 〜 ${result.previousTo}`
              : ""}
          </p>
          {result.rows.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-white p-6 text-center text-sm text-slate-700">
              該当する売上はありません。
            </p>
          ) : (
            <>
              {showChart && <SalesChart result={result} theme={CHART_THEMES.sales} />}
              <ItemCategoryGroupNote groupBy={result.groupBy} />
              <SalesResultTable result={result} />
            </>
          )}
          <p className="text-xs text-slate-700">
            粗利 = 原価が分かる純売上 − 原価。原価は品目ごとの期間内の仕入の平均単価で計算しています。品目が無い明細と、期間に仕入の無い品目の売上は原価不明として粗利から外し、別の列に示します。件数は伝票の数です(行の件数の合計は、合計の件数と一致しない場合があります)。
          </p>
        </section>
      )}
    </div>
  );
}
