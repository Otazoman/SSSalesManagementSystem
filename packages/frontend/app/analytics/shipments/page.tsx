"use client";

import { MOVEMENT_TYPE_FILTER_LABELS, MOVEMENT_TYPE_VALUES } from "shared/analytics/movements";
import { SHIPMENTS_GROUP_BY_LABELS, SHIPMENTS_GROUP_BY_VALUES, type ShipmentsAnalyticsResponse, type ShipmentsGroupBy } from "shared/analytics/shipments";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { AnalyticsConditionForm } from "../_shared/AnalyticsConditionForm";
import { AnalyticsResultSection } from "../_shared/AnalyticsResultSection";
import { CHART_THEMES } from "../_shared/charts/chart-palette";
import type { AnalyticsColumn } from "../_shared/analytics-columns";
import { useAnalyticsSearch } from "../_shared/use-analytics-search";
import { MOVEMENT_NOTE } from "../_shared/movement-note";

type Totals = ShipmentsAnalyticsResponse["totals"];

/** 表と CSV の列(前年と比べる時は前年の数量と増減率を足す) */
function columnsFor(compare: boolean): AnalyticsColumn<Totals>[] {
  return [
    { label: "数量", kind: "number", value: (a) => a.quantity },
    { label: "件数", kind: "number", value: (a) => a.count },
    ...(compare
      ? [
          { label: "前年の数量", kind: "number" as const, value: (a: Totals) => a.previousQuantity },
          { label: "増減率", kind: "signedPercent" as const, value: (a: Totals) => a.changeRate },
        ]
      : []),
  ];
}

const GROUP_BY_OPTIONS = SHIPMENTS_GROUP_BY_VALUES.map((value) => ({ value, label: SHIPMENTS_GROUP_BY_LABELS[value] }));
const MOVEMENT_TYPE_OPTIONS = MOVEMENT_TYPE_VALUES.map((value) => ({ value, label: MOVEMENT_TYPE_FILTER_LABELS[value] }));

export default function AnalyticsShipmentsPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();
  const search = useAnalyticsSearch<ShipmentsAnalyticsResponse>("/api/analytics/shipments", ["CUSTOMER", "BOTH"], {
    warehouse: true,
    movementType: true,
  });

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
        title="📤 出荷の分析"
        description="出荷日の期間・条件を指定して、出荷の数量・件数を集計します。確定した出荷だけを数えます。"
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
        warehouse={{ value: search.warehouseId, options: search.warehouses, onChange: search.setWarehouseId }}
        movementType={{ value: search.movementType, options: MOVEMENT_TYPE_OPTIONS, onChange: search.setMovementType }}
        compare={search.compare}
        onCompareChange={search.setCompare}
        loading={search.loading}
        onSubmit={search.search}
        onClear={search.clearConditions}
        canCsv={!!result && result.rows.length > 0}
        onCsv={() => search.downloadCsv(columnsFor, SHIPMENTS_GROUP_BY_LABELS, "shipments_analysis")}
        message={search.error ?? search.csvError}
        masterLoadFailures={search.masterLoadFailures}
      />
      {result && (
        <AnalyticsResultSection
          result={result}
          theme={CHART_THEMES.shipments}
          groupLabel={SHIPMENTS_GROUP_BY_LABELS[result.groupBy as ShipmentsGroupBy]}
          columns={columnsFor(result.compare)}
          chart={{
            valueLabel: "出荷数量",
            compareLabel: "前年の出荷数量",
            value: (a) => a.quantity,
            previous: (a) => a.previousQuantity,
          }}
          note={MOVEMENT_NOTE}
          emptyMessage="該当する出荷はありません。"
        />
      )}
    </div>
  );
}
