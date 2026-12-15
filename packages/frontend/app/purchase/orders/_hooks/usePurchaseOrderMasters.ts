import useSWR from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import {
  ItemMaster,
  ProjectLookup,
  PartnerLookup,
  UserOption,
  UnitLookup,
  TaxCategoryLookup,
  AccountLookup,
  BusinessLocationLookup,
  WarehouseLookup,
} from "../_types";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";

// 購買発注で使うマスタは、各 key を独立して読む(1つの失敗が他に影響しない)。読み込みは MASTER の preset(5分)
const NONE: never[] = [];

function fetchMaster<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

export function usePurchaseOrderMasters({ canRead }: { canRead: boolean }) {
  // 購買申請Phase3フォローアップで確立した設計: グループ化を一切せず、各マスタ取得を
  // 完全に独立させる(1つの失敗が他に一切影響しない)
  const items = useSWR<ItemMaster[]>(
    canRead ? "/api/products" : null,
    fetchMaster<ItemMaster[]>,
    masterSwrOptions("品目マスタ"),
  );
  const projects = useSWR<ProjectLookup[]>(
    canRead ? "/api/projects?status=active" : null,
    fetchMaster<ProjectLookup[]>,
    masterSwrOptions("プロジェクトマスタ"),
  );
  const users = useSWR<UserOption[]>(
    canRead ? "/api/users" : null,
    fetchMaster<UserOption[]>,
    masterSwrOptions("ユーザーマスタ"),
  );
  // BUG-067: 兼用(BOTH)の取引先も仕入先に選べるようにする
  const suppliers = useSWR<PartnerLookup[]>(
    canRead ? "/api/partners?type=SUPPLIER&type=BOTH" : null,
    () => fetchPartnersOfTypes<PartnerLookup>(["SUPPLIER", "BOTH"]),
    masterSwrOptions("仕入先マスタ"),
  );
  const units = useSWR<UnitLookup[]>(canRead ? "/api/units" : null, fetchMaster<UnitLookup[]>, masterSwrOptions("単位マスタ"));
  const taxCategories = useSWR<TaxCategoryLookup[]>(
    canRead ? "/api/tax-categories" : null,
    fetchMaster<TaxCategoryLookup[]>,
    masterSwrOptions("税区分マスタ"),
  );
  const accounts = useSWR<AccountLookup[]>(
    canRead ? "/api/accounts" : null,
    fetchMaster<AccountLookup[]>,
    masterSwrOptions("勘定科目マスタ"),
  );
  // 新規要望(2026-09-23): 納品場所の「拠点用」「倉庫用」選択
  const businessLocations = useSWR<BusinessLocationLookup[]>(
    canRead ? "/api/business-locations?status=active" : null,
    fetchMaster<BusinessLocationLookup[]>,
    masterSwrOptions("営業拠点マスタ"),
  );
  const warehouses = useSWR<WarehouseLookup[]>(
    canRead ? "/api/warehouses?status=active" : null,
    fetchMaster<WarehouseLookup[]>,
    masterSwrOptions("倉庫マスタ"),
  );

  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "品目マスタ", error: items.error, retry: items.mutate },
    { label: "プロジェクトマスタ", error: projects.error, retry: projects.mutate },
    { label: "ユーザーマスタ", error: users.error, retry: users.mutate },
    { label: "仕入先マスタ", error: suppliers.error, retry: suppliers.mutate },
    { label: "単位マスタ", error: units.error, retry: units.mutate },
    { label: "税区分マスタ", error: taxCategories.error, retry: taxCategories.mutate },
    { label: "勘定科目マスタ", error: accounts.error, retry: accounts.mutate },
    { label: "営業拠点マスタ", error: businessLocations.error, retry: businessLocations.mutate },
    { label: "倉庫マスタ", error: warehouses.error, retry: warehouses.mutate },
  ]);

  return {
    masterLoadFailures,
    allItems: items.data ?? NONE,
    projects: projects.data ?? NONE,
    suppliers: suppliers.data ?? NONE,
    userMaster: users.data ?? NONE,
    units: units.data ?? NONE,
    taxCategories: taxCategories.data ?? NONE,
    accounts: accounts.data ?? NONE,
    businessLocations: businessLocations.data ?? NONE,
    warehouses: warehouses.data ?? NONE,
  };
}

export type PurchaseOrderMasters = ReturnType<typeof usePurchaseOrderMasters>;
