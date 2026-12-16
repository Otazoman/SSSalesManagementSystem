"use client";

import { PURCHASES_GROUP_BY_LABELS, PURCHASES_GROUP_BY_VALUES, type PurchasesAnalyticsResponse, type PurchasesGroupBy } from "shared/analytics/purchases";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { AnalyticsConditionForm } from "../_shared/AnalyticsConditionForm";
import { AnalyticsResultSection } from "../_shared/AnalyticsResultSection";
import { CHART_THEMES } from "../_shared/charts/chart-palette";
import type { AnalyticsColumn } from "../_shared/analytics-columns";
import { useAnalyticsSearch } from "../_shared/use-analytics-search";

type Totals = PurchasesAnalyticsResponse["totals"];

/** 表と CSV の列(返品・値引・訂正は負の値のまま並べ、純仕入で合計する。前年と比べる時は前年の純仕入と増減率を足す) */
function columnsFor(compare: boolean): AnalyticsColumn<Totals>[] {
  return [
    { label: "仕入", kind: "number", value: (a) => a.purchase },
    { label: "返品", kind: "number", value: (a) => a.returns },
    { label: "値引", kind: "number", value: (a) => a.discounts },
    { label: "訂正", kind: "number", value: (a) => a.corrections },
    { label: "純仕入", kind: "number", value: (a) => a.netAmount },
    { label: "純数量", kind: "number", value: (a) => a.netQuantity },
    { label: "件数", kind: "number", value: (a) => a.count },
    ...(compare
      ? [
          { label: "前年の純仕入", kind: "number" as const, value: (a: Totals) => a.previousNetAmount },
          { label: "増減率", kind: "signedPercent" as const, value: (a: Totals) => a.changeRate },
        ]
      : []),
  ];
}

const GROUP_BY_OPTIONS = PURCHASES_GROUP_BY_VALUES.map((value) => ({ value, label: PURCHASES_GROUP_BY_LABELS[value] }));

export default function AnalyticsPurchasesPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();
  const search = useAnalyticsSearch<PurchasesAnalyticsResponse>("/api/analytics/purchases", ["SUPPLIER", "BOTH"]);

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
        title="📦 仕入の分析"
        description="仕入日の期間・条件を指定して、仕入・返品・値引・訂正の金額を純額で集計します。金額は税抜・円です。"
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
        onCsv={() => search.downloadCsv(columnsFor, PURCHASES_GROUP_BY_LABELS, "purchases_analysis")}
        message={search.error ?? search.csvError}
        masterLoadFailures={search.masterLoadFailures}
      />
      {result && (
        <AnalyticsResultSection
          result={result}
          theme={CHART_THEMES.purchases}
          groupLabel={PURCHASES_GROUP_BY_LABELS[result.groupBy as PurchasesGroupBy]}
          columns={columnsFor(result.compare)}
          chart={{
            valueLabel: "純仕入",
            compareLabel: "前年の純仕入",
            value: (a) => a.netAmount,
            previous: (a) => a.previousNetAmount,
          }}
          note="仕入日(日本時間)の期間で、承認済み(APPROVED)の仕入を集計しています。返品・値引・訂正は負の値として純仕入に含めています。件数は伝票の数です(行の件数の合計は、合計の件数と一致しない場合があります)。金額は税抜・円です。"
          emptyMessage="該当する仕入はありません。"
        />
      )}
    </div>
  );
}
