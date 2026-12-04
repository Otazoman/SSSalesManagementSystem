import { useCompanySettingsData } from "../data/use-company-settings-data";

/**
 * 会社設定の`is_pagination_enabled`フラグを取得する共通hook。
 * ページネーションを使う機能（`use-paginated-list`/`Pagination`と併用）はすべてこれ経由で取得する
 * （company-settings取得を機能ごとに重複させない）。
 */
export function usePaginationSetting() {
  const { settings, isLoading } = useCompanySettingsData();
  return {
    paginationEnabled: settings?.is_pagination_enabled === true,
    loading: isLoading,
  };
}
