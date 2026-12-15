"use client";

import { useState } from "react";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { StatusTabs } from "../../_shared/ui/StatusTabs";
import { useAnalyticsMasters } from "./_hooks/useAnalyticsMasters";
import { BacklogTab } from "./_components/BacklogTab";
import { PurchaseBacklogTab } from "./_components/PurchaseBacklogTab";
import { StockTab } from "./_components/StockTab";
import { AbcTab } from "./_components/AbcTab";
import { MasterLoadErrorNotice } from "../../_shared/ui/MasterLoadErrorNotice";

type InventoryTab = "backlog" | "purchaseBacklog" | "stock" | "abc";

const TAB_OPTIONS: { value: InventoryTab; label: string }[] = [
  { value: "backlog", label: "受注残" },
  { value: "purchaseBacklog", label: "発注残" },
  { value: "stock", label: "在庫" },
  { value: "abc", label: "ABC分析" },
];

export default function AnalyticsInventoryPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();
  const [tab, setTab] = useState<InventoryTab>("backlog");
  const masters = useAnalyticsMasters(!permsLoading && canRead);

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
      <PageHeader title="🏭 注残・在庫の分析" description="受注残・発注残、在庫の動きの停滞、品目ごとの売上・仕入の構成(ABC分析)を確認します。" />
      <MasterLoadErrorNotice failures={masters.masterLoadFailures} />

      <div className="max-w-md">
        <StatusTabs options={TAB_OPTIONS} value={tab} onChange={setTab} />
      </div>

      {tab === "backlog" && <BacklogTab />}
      {tab === "purchaseBacklog" && <PurchaseBacklogTab />}
      {tab === "stock" && <StockTab warehouses={masters.warehouses} />}
      {tab === "abc" && <AbcTab />}
    </div>
  );
}
