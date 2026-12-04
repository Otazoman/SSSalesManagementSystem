import useSWR from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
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

function masterOptions(label: string) {
  return {
    ...MASTER_SWR_OPTIONS,
    onError: (error: unknown) => console.error(`${label}マスタの取得に失敗しました`, error),
  };
}

export function usePurchaseOrderMasters({ canRead }: { canRead: boolean }) {
  // 購買申請Phase3フォローアップで確立した設計: グループ化を一切せず、各マスタ取得を
  // 完全に独立させる(1つの失敗が他に一切影響しない)
  const items = useSWR<ItemMaster[]>(
    canRead ? "/api/products" : null,
    fetchMaster<ItemMaster[]>,
    masterOptions("品目"),
  );
  const projects = useSWR<ProjectLookup[]>(
    canRead ? "/api/projects?status=active" : null,
    fetchMaster<ProjectLookup[]>,
    masterOptions("プロジェクト"),
  );
  const users = useSWR<UserOption[]>(
    canRead ? "/api/users" : null,
    fetchMaster<UserOption[]>,
    masterOptions("ユーザー"),
  );
  // BUG-067: 兼用(BOTH)の取引先も仕入先に選べるようにする
  const suppliers = useSWR<PartnerLookup[]>(
    canRead ? "/api/partners?type=SUPPLIER&type=BOTH" : null,
    () => fetchPartnersOfTypes<PartnerLookup>(["SUPPLIER", "BOTH"]),
    masterOptions("仕入先"),
  );
  const units = useSWR<UnitLookup[]>(canRead ? "/api/units" : null, fetchMaster<UnitLookup[]>, masterOptions("単位"));
  const taxCategories = useSWR<TaxCategoryLookup[]>(
    canRead ? "/api/tax-categories" : null,
    fetchMaster<TaxCategoryLookup[]>,
    masterOptions("税区分"),
  );
  const accounts = useSWR<AccountLookup[]>(
    canRead ? "/api/accounts" : null,
    fetchMaster<AccountLookup[]>,
    masterOptions("勘定科目"),
  );
  // 新規要望(2026-09-23): 納品場所の「拠点用」「倉庫用」選択
  const businessLocations = useSWR<BusinessLocationLookup[]>(
    canRead ? "/api/business-locations?status=active" : null,
    fetchMaster<BusinessLocationLookup[]>,
    masterOptions("営業拠点"),
  );
  const warehouses = useSWR<WarehouseLookup[]>(
    canRead ? "/api/warehouses?status=active" : null,
    fetchMaster<WarehouseLookup[]>,
    masterOptions("倉庫"),
  );

  return {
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
