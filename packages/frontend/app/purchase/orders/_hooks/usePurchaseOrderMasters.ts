import { useState, useEffect } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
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

export function usePurchaseOrderMasters({ canRead }: { canRead: boolean }) {
  const [allItems, setAllItems] = useState<ItemMaster[]>([]);
  const [projects, setProjects] = useState<ProjectLookup[]>([]);
  const [suppliers, setSuppliers] = useState<PartnerLookup[]>([]);
  const [userMaster, setUserMaster] = useState<UserOption[]>([]);
  const [units, setUnits] = useState<UnitLookup[]>([]);
  const [taxCategories, setTaxCategories] = useState<TaxCategoryLookup[]>([]);
  const [accounts, setAccounts] = useState<AccountLookup[]>([]);
  // 新規要望(2026-09-23): 納品場所の「拠点用」「倉庫用」選択
  const [businessLocations, setBusinessLocations] = useState<BusinessLocationLookup[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseLookup[]>([]);

  useEffect(() => {
    if (!canRead) return;

    // 購買申請Phase3フォローアップで確立した設計: グループ化を一切せず、各マスタ取得を
    // Promise.allSettledで完全に独立させる(1つの失敗が他に一切影響しない)
    async function loadMasterData() {
      const [
        itemsResult,
        projectsResult,
        usersResult,
        suppliersResult,
        unitsResult,
        taxCategoriesResult,
        accountsResult,
        businessLocationsResult,
        warehousesResult,
      ] = await Promise.allSettled([
        apiFetch<ItemMaster[]>("/api/products"),
        apiFetch<ProjectLookup[]>("/api/projects?status=active"),
        apiFetch<UserOption[]>("/api/users"),
        // BUG-067: 兼用(BOTH)の取引先も仕入先に選べるようにする
        fetchPartnersOfTypes<PartnerLookup>(["SUPPLIER", "BOTH"]),
        apiFetch<UnitLookup[]>("/api/units"),
        apiFetch<TaxCategoryLookup[]>("/api/tax-categories"),
        apiFetch<AccountLookup[]>("/api/accounts"),
        apiFetch<BusinessLocationLookup[]>("/api/business-locations?status=active"),
        apiFetch<WarehouseLookup[]>("/api/warehouses?status=active"),
      ]);

      if (itemsResult.status === "fulfilled") setAllItems(itemsResult.value);
      else console.error("品目マスタの取得に失敗しました", itemsResult.reason);

      if (projectsResult.status === "fulfilled") setProjects(projectsResult.value);
      else console.error("プロジェクトマスタの取得に失敗しました", projectsResult.reason);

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

      if (businessLocationsResult.status === "fulfilled") setBusinessLocations(businessLocationsResult.value);
      else console.error("営業拠点マスタの取得に失敗しました", businessLocationsResult.reason);

      if (warehousesResult.status === "fulfilled") setWarehouses(warehousesResult.value);
      else console.error("倉庫マスタの取得に失敗しました", warehousesResult.reason);
    }

    void loadMasterData();
  }, [canRead]);

  return {
    allItems,
    projects,
    suppliers,
    userMaster,
    units,
    taxCategories,
    accounts,
    businessLocations,
    warehouses,
  };
}

export type PurchaseOrderMasters = ReturnType<typeof usePurchaseOrderMasters>;
