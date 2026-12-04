"use client";

import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";

export default function AnalyticsInventoryPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();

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
      <PageHeader title="🏭 受注残・在庫の分析" description="受注残、在庫の動きの停滞、品目ごとの売上の構成(ABC分析)を確認します。" />
    </div>
  );
}
