"use client";

import { QUOTES_GROUP_BY_LABELS, QUOTES_GROUP_BY_VALUES, type QuotesAnalyticsResponse, type QuotesGroupBy } from "shared/analytics/quotes";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { AnalyticsConditionForm } from "../_shared/AnalyticsConditionForm";
import { AnalyticsResultSection } from "../_shared/AnalyticsResultSection";
import { CHART_THEMES } from "../_shared/charts/chart-palette";
import type { AnalyticsColumn } from "../_shared/analytics-columns";
import { useAnalyticsSearch } from "../_shared/use-analytics-search";

type Totals = QuotesAnalyticsResponse["totals"];

/** 表と CSV の列(前年と比べる時は前年の金額と増減率を足す) */
function columnsFor(compare: boolean): AnalyticsColumn<Totals>[] {
  return [
    { label: "金額", kind: "number", value: (a) => a.amount },
    { label: "数量", kind: "number", value: (a) => a.quantity },
    { label: "件数", kind: "number", value: (a) => a.count },
    ...(compare
      ? [
          { label: "前年の金額", kind: "number" as const, value: (a: Totals) => a.previousAmount },
          { label: "増減率", kind: "signedPercent" as const, value: (a: Totals) => a.changeRate },
        ]
      : []),
  ];
}

const GROUP_BY_OPTIONS = QUOTES_GROUP_BY_VALUES.map((value) => ({ value, label: QUOTES_GROUP_BY_LABELS[value] }));

export default function AnalyticsQuotesPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();
  const search = useAnalyticsSearch<QuotesAnalyticsResponse>("/api/analytics/quotes", ["CUSTOMER", "BOTH", "PROSPECT"]);

  if (permsLoading) return <LoadingGate />;
  if (!canRead) {
    return (
      <AccessDeniedInline
        title="🔒 この画面を閲覧する権限がありません"
        description="管理者にお問い合わせください。"
      />
    );
  }

  const { result } = search;
  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="📄 見積の分析"
        description="見積日の期間・条件を指定して、見積の金額・数量・件数を集計します。金額は税抜・円です。"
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
        onCsv={() => search.downloadCsv(columnsFor, QUOTES_GROUP_BY_LABELS, "quotes_analysis")}
        message={search.error ?? search.csvError}
        masterLoadFailures={search.masterLoadFailures}
      />
      {result && (
        <AnalyticsResultSection
          result={result}
          theme={CHART_THEMES.quotes}
          groupLabel={QUOTES_GROUP_BY_LABELS[result.groupBy as QuotesGroupBy]}
          columns={columnsFor(result.compare)}
          chart={{
            valueLabel: "見積金額",
            compareLabel: "前年の見積金額",
            value: (a) => a.amount,
            previous: (a) => a.previousAmount,
          }}
          note="見積日(日本時間)の期間で、承認済み(APPROVED)と失注(LOST)の見積の明細を集計しています。件数は見積伝票の数です(行の件数の合計は、合計の件数と一致しない場合があります)。"
          emptyMessage="該当する見積はありません。"
        />
      )}
    </div>
  );
}
