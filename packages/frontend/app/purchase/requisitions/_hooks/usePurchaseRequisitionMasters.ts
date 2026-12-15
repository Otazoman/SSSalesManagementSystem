import useSWR from "swr";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import type {
  ProjectLookup,
  DepartmentOption,
  UserOption,
  UnitLookup,
  TaxCategoryLookup,
  AccountLookup,
} from "../_types";

// 購買申請の画面で使うマスタ(プロジェクト・部署・ユーザー・単位・税区分・勘定科目)の取得。
// 品目・仕入先は全件を読まず、候補検索(ProductSearchSelect・PartnerSearchSelect)で選ぶ(PERF-13)。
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
    { label: "プロジェクトマスタ", error: projects.error, retry: projects.mutate },
    { label: "部署マスタ", error: departments.error, retry: departments.mutate },
    { label: "ユーザーマスタ", error: users.error, retry: users.mutate },
    { label: "単位マスタ", error: units.error, retry: units.mutate },
    { label: "税区分マスタ", error: taxCategories.error, retry: taxCategories.mutate },
    { label: "勘定科目マスタ", error: accounts.error, retry: accounts.mutate },
  ]);

  return {
    masterLoadFailures,
    projects: projects.data ?? NONE,
    orgDepartments: departments.data ?? NONE,
    userMaster: users.data ?? NONE,
    units: units.data ?? NONE,
    taxCategories: taxCategories.data ?? NONE,
    accounts: accounts.data ?? NONE,
  };
}
