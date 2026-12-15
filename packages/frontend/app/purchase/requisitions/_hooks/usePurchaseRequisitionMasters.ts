import useSWR from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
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
  const items = useSWR<ItemMaster[]>(enabled ? "/api/products" : null, fetchMaster<ItemMaster[]>, masterSwrOptions("品目マスタ"));
  const projects = useSWR<ProjectLookup[]>(
    enabled ? "/api/projects?status=active" : null,
    fetchMaster<ProjectLookup[]>,
    masterSwrOptions("プロジェクトマスタ"),
  );
  const departments = useSWR<DepartmentOption[]>(
    enabled ? "/api/departments?status=active" : null,
    fetchMaster<DepartmentOption[]>,
    masterSwrOptions("部署マスタ"),
  );
  const users = useSWR<UserOption[]>(enabled ? "/api/users" : null, fetchMaster<UserOption[]>, masterSwrOptions("ユーザーマスタ"));
  // BUG-067: 兼用(BOTH)の取引先も仕入先に選べるようにする
  const suppliers = useSWR<PartnerLookup[]>(
    enabled ? "/api/partners?type=SUPPLIER&type=BOTH" : null,
    () => fetchPartnersOfTypes<PartnerLookup>(["SUPPLIER", "BOTH"]),
    masterSwrOptions("仕入先マスタ"),
  );
  const units = useSWR<UnitLookup[]>(enabled ? "/api/units" : null, fetchMaster<UnitLookup[]>, masterSwrOptions("単位マスタ"));
  const taxCategories = useSWR<TaxCategoryLookup[]>(
    enabled ? "/api/tax-categories" : null,
    fetchMaster<TaxCategoryLookup[]>,
    masterSwrOptions("税区分マスタ"),
  );
  const accounts = useSWR<AccountLookup[]>(
    enabled ? "/api/accounts" : null,
    fetchMaster<AccountLookup[]>,
    masterSwrOptions("勘定科目マスタ"),
  );

  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "品目マスタ", error: items.error, retry: items.mutate },
    { label: "プロジェクトマスタ", error: projects.error, retry: projects.mutate },
    { label: "部署マスタ", error: departments.error, retry: departments.mutate },
    { label: "ユーザーマスタ", error: users.error, retry: users.mutate },
    { label: "仕入先マスタ", error: suppliers.error, retry: suppliers.mutate },
    { label: "単位マスタ", error: units.error, retry: units.mutate },
    { label: "税区分マスタ", error: taxCategories.error, retry: taxCategories.mutate },
    { label: "勘定科目マスタ", error: accounts.error, retry: accounts.mutate },
  ]);

  return {
    masterLoadFailures,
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
