import useSWR from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import type {
  ItemMaster,
  ProjectLookup,
  DepartmentOption,
  PartnerLookup,
  UserOption,
  UnitLookup,
  TaxCategoryLookup,
  AccountLookup,
} from "../_types";
import { fetchPartnersOfTypes } from "../../../_shared/partner-options";

// 購買申請の画面で使うマスタ(品目・プロジェクト・部署・仕入先・ユーザー・単位・税区分・勘定科目)の取得。
// 各取得は独立しており、1つの失敗が他に影響しない。読み込みは MASTER の preset(5分)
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

export function usePurchaseRequisitionMasters({
  canRead,
  permsLoading,
}: {
  canRead: boolean;
  permsLoading: boolean;
}) {
  // グループ化を一切せず、各マスタ取得を完全に独立させる。1つ前の修正で
  // 「品目/勘定科目/部署」を新規追加の「ユーザー」取得と同じグループにまとめてしまい、
  // ユーザー取得の失敗が他の3つまで巻き添えにする同種のバグを再発させていたため、
  // 各取得は独立した useSWR にし、1つの失敗が他に一切影響しない設計にする
  const enabled = !permsLoading && canRead;

  // Item9 Phase3フォローアップで発覚した不具合修正: "/api/items"という存在しないエンドポイントを
  // 呼んでいたため品目マスタが常に空だった。品目(products)マスタは/api/products(quotesの
  // ProductMasterと同じ、内部的にitemsテーブルを参照)を使う
  const items = useSWR<ItemMaster[]>(enabled ? "/api/products" : null, fetchMaster<ItemMaster[]>, masterOptions("品目"));
  const projects = useSWR<ProjectLookup[]>(
    enabled ? "/api/projects?status=active" : null,
    fetchMaster<ProjectLookup[]>,
    masterOptions("プロジェクト"),
  );
  const departments = useSWR<DepartmentOption[]>(
    enabled ? "/api/departments?status=active" : null,
    fetchMaster<DepartmentOption[]>,
    masterOptions("部署"),
  );
  const users = useSWR<UserOption[]>(enabled ? "/api/users" : null, fetchMaster<UserOption[]>, masterOptions("ユーザー"));
  // BUG-067: 兼用(BOTH)の取引先も仕入先に選べるようにする
  const suppliers = useSWR<PartnerLookup[]>(
    enabled ? "/api/partners?type=SUPPLIER&type=BOTH" : null,
    () => fetchPartnersOfTypes<PartnerLookup>(["SUPPLIER", "BOTH"]),
    masterOptions("仕入先"),
  );
  const units = useSWR<UnitLookup[]>(enabled ? "/api/units" : null, fetchMaster<UnitLookup[]>, masterOptions("単位"));
  const taxCategories = useSWR<TaxCategoryLookup[]>(
    enabled ? "/api/tax-categories" : null,
    fetchMaster<TaxCategoryLookup[]>,
    masterOptions("税区分"),
  );
  const accounts = useSWR<AccountLookup[]>(
    enabled ? "/api/accounts" : null,
    fetchMaster<AccountLookup[]>,
    masterOptions("勘定科目"),
  );

  return {
    allItems: items.data ?? NONE,
    projects: projects.data ?? NONE,
    orgDepartments: departments.data ?? NONE,
    suppliers: suppliers.data ?? NONE,
    userMaster: users.data ?? NONE,
    units: units.data ?? NONE,
    taxCategories: taxCategories.data ?? NONE,
    accounts: accounts.data ?? NONE,
  };
}
