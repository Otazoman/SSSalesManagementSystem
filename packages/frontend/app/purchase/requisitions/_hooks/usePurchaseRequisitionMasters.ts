import { useState, useEffect } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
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
// 各取得は独立しており、1つの失敗が他に影響しない
export function usePurchaseRequisitionMasters({
  canRead,
  permsLoading,
}: {
  canRead: boolean;
  permsLoading: boolean;
}) {
  const [allItems, setAllItems] = useState<ItemMaster[]>([]);
  const [projects, setProjects] = useState<ProjectLookup[]>([]);
  const [orgDepartments, setOrgDepartments] = useState<DepartmentOption[]>([]);
  const [suppliers, setSuppliers] = useState<PartnerLookup[]>([]);
  const [userMaster, setUserMaster] = useState<UserOption[]>([]);
  const [units, setUnits] = useState<UnitLookup[]>([]);
  const [taxCategories, setTaxCategories] = useState<TaxCategoryLookup[]>([]);
  const [accounts, setAccounts] = useState<AccountLookup[]>([]);

  useEffect(() => {
    if (permsLoading || !canRead) return;

    // グループ化を一切せず、7つのマスタ取得を完全に独立させる。1つ前の修正で
    // 「品目/勘定科目/部署」を新規追加の「ユーザー」取得と同じグループにまとめてしまい、
    // ユーザー取得の失敗が他の3つまで巻き添えにする同種のバグを再発させていたため、
    // 今回はPromise.allSettledで各取得を完全に独立させ、1つの失敗が他に一切影響しない設計にする
    async function loadMasterData() {
      const [
        itemsResult,
        projectsResult,
        deptsResult,
        usersResult,
        suppliersResult,
        unitsResult,
        taxCategoriesResult,
        accountsResult,
      ] = await Promise.allSettled([
        // Item9 Phase3フォローアップで発覚した不具合修正: "/api/items"という存在しないエンドポイントを
        // 呼んでいたため品目マスタが常に空だった。品目(products)マスタは/api/products(quotesの
        // ProductMasterと同じ、内部的にitemsテーブルを参照)を使う
        apiFetch<ItemMaster[]>("/api/products"),
        apiFetch<ProjectLookup[]>("/api/projects?status=active"),
        apiFetch<DepartmentOption[]>("/api/departments?status=active"),
        apiFetch<UserOption[]>("/api/users"),
        // BUG-067: 兼用(BOTH)の取引先も仕入先に選べるようにする
        fetchPartnersOfTypes<PartnerLookup>(["SUPPLIER", "BOTH"]),
        apiFetch<UnitLookup[]>("/api/units"),
        apiFetch<TaxCategoryLookup[]>("/api/tax-categories"),
        apiFetch<AccountLookup[]>("/api/accounts"),
      ]);

      if (itemsResult.status === "fulfilled") setAllItems(itemsResult.value);
      else console.error("品目マスタの取得に失敗しました", itemsResult.reason);

      if (projectsResult.status === "fulfilled") setProjects(projectsResult.value);
      else console.error("プロジェクトマスタの取得に失敗しました", projectsResult.reason);

      if (deptsResult.status === "fulfilled") setOrgDepartments(deptsResult.value);
      else console.error("部署マスタの取得に失敗しました", deptsResult.reason);

      if (usersResult.status === "fulfilled") setUserMaster(usersResult.value);
      else console.error("ユーザーマスタの取得に失敗しました", usersResult.reason);

      if (suppliersResult.status === "fulfilled") setSuppliers(suppliersResult.value);
      else console.error("仕入先マスタの取得に失敗しました", suppliersResult.reason);

      if (unitsResult.status === "fulfilled") setUnits(unitsResult.value);
      else console.error("単位マスタの取得に失敗しました", unitsResult.reason);

      if (taxCategoriesResult.status === "fulfilled") setTaxCategories(taxCategoriesResult.value);
      else console.error("税区分マスタの取得に失敗しました", taxCategoriesResult.reason);

      if (accountsResult.status === "fulfilled") setAccounts(accountsResult.value);
      else console.error("勘定科目マスタの取得に失敗しました", accountsResult.reason);
    }

    void loadMasterData();
  }, [permsLoading, canRead]);

  return { allItems, projects, orgDepartments, suppliers, userMaster, units, taxCategories, accounts };
}
