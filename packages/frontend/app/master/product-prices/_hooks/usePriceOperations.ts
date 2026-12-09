import { useState, useEffect, useCallback, useRef } from "react";
import useSWR from "swr";
import { PriceRecord, MasterItem, MasterPartner, UnitLookup } from "../_types";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import {
  shouldUseRegisterRequest,
  useLatestRequest,
} from "../../_shared/use-request-status";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import type { ApplicantDepartmentOption } from "../../../types";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { usePriceRowActions } from "./usePriceRowActions";

export const initialPriceFormState = {
  id: "",
  itemId: "",
  priceType: "SALES" as "SALES" | "PURCHASE",
  partnerId: "",
  minQuantity: 0,
  unitPrice: 0,
  unitCode: "PCS",
  status: "temporary" as "temporary" | "active" | "suspended",
};

interface UsePriceOperationsProps {
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  isProductPriceWfEnabled?: boolean;
  departments?: ApplicantDepartmentOption[];
  onSuccess?: (msg: string) => void;
  onError?: (msg: string) => void;
  onClose?: () => void;
}

const NO_ITEMS: MasterItem[] = [];
const NO_PARTNERS: MasterPartner[] = [];
const NO_UNITS: UnitLookup[] = [];

export function usePriceOperations({
  canCreate,
  canUpdate,
  canDelete,
  isProductPriceWfEnabled = false,
  departments = [],
  onSuccess,
  onError,
  onClose,
}: UsePriceOperationsProps) {
  const confirm = useConfirm();
  const { paginationEnabled, loading: paginationSettingLoading } = usePaginationSetting();
  // 追加要望F: 複数部門所属時の申請部門選択(初期値は所属部門の先頭=従来の暗黙動作と同じ)。
  // departmentsはusePagePermissions()から非同期に取得されるため、useState初期値だけでは
  // 反映されない場合がある。ロード完了後にuseEffectで未選択(null)の場合のみ先頭部門を
  // 補完する(ユーザーが既に選択した値は上書きしない)。
  const [applicantDepartmentSurrogateId, setApplicantDepartmentSurrogateId] =
    useState<string | null>(null);
  useEffect(() => {
    if (applicantDepartmentSurrogateId === null && departments.length > 0) {
      setApplicantDepartmentSurrogateId(departments[0].surrogateId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departments]);

  // マスタデータ(単価の選択肢)。以前の Promise.all と同じ読み込み先。各マスタは独立して読む(MASTER: 5分キャッシュ)
  const lookupOptions = {
    ...MASTER_SWR_OPTIONS,
    onError: (e: unknown) => console.error("マスタ取得エラー", e),
  };
  const { data: itemData } = useSWR<MasterItem[]>(
    "/api/products?status=active",
    (url: string) => swrFetcher(url) as Promise<MasterItem[]>,
    lookupOptions,
  );
  const { data: partnerData } = useSWR<MasterPartner[]>(
    "/api/partners?status=all",
    (url: string) => swrFetcher(url) as Promise<MasterPartner[]>,
    lookupOptions,
  );
  const { data: unitData } = useSWR<UnitLookup[]>(
    "/api/units",
    (url: string) => swrFetcher(url) as Promise<UnitLookup[]>,
    lookupOptions,
  );
  const items = itemData ?? NO_ITEMS;
  const partners = partnerData ?? NO_PARTNERS;
  const units = unitData ?? NO_UNITS;
  // 読み込んだ後、最初の1回だけ既定の品目・単位を入れる(以前の「マウント時の1回」と同じ)
  const defaultsAppliedRef = useRef(false);

  // フォーム用統合State
  const [formData, setFormData] = useState(initialPriceFormState);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<PriceRecord | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 検索用State
  const [searchItemId, setSearchItemId] = useState("");
  const [searchPriceType, setSearchPriceType] = useState("");
  const [searchPartnerId, setSearchPartnerId] = useState("");
  const [searchStatus, setSearchStatus] = useState("");

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const latestRequest = useLatestRequest(
    editingId && isProductPriceWfEnabled
      ? `/api/workflow-tasks/request-status/${editingId}?targetType=master_prices`
      : null,
    formData.status,
  );
  const wfStatus = latestRequest?.status ?? null;

  // 取引先マスタ等と同じロック機構: 編集中の単価設定が承認ワークフロー審査中(PENDING)なら、
  // フォームを完全ロックする(上書き・再編集防止)
  const isPriceCurrentlyLocked =
    !!editingId &&
    isProductPriceWfEnabled &&
    formData.status === "temporary" &&
    wfStatus === "PENDING";

  // フィールド更新ハンドラー
  // itemId変更時は、選択された商品の基本単位(baseUnitCode)へunitCodeを自動追従させる
  // (商品単価マスタの単位を商品マスタの単位と連動させるため)
  const handleInputChange = (
    field: keyof typeof initialPriceFormState,
    value: string | number,
  ) => {
    setFormData((prev) => {
      if (field === "itemId") {
        const matchedItem = items.find((i) => i.id === value);
        return {
          ...prev,
          itemId: value as string,
          unitCode: matchedItem?.baseUnitCode || prev.unitCode,
        };
      }
      return { ...prev, [field]: value };
    });
  };

  // フォーム閉じる＆初期化
  // 単位(unitCode)は商品マスタの基本単位(baseUnitCode)と連動させる。単価設定側で独自に
  // 単位を選ばせると商品マスタの単位と食い違うデータが登録できてしまっていたため、
  // 対象品目から自動的に導出する。
  const handleCloseForm = useCallback(() => {
    const defaultItem = items.length > 0 ? items[0] : null;
    setFormData({
      ...initialPriceFormState,
      status: isProductPriceWfEnabled ? "temporary" : "active",
      itemId: defaultItem ? defaultItem.id : "",
      unitCode:
        defaultItem?.baseUnitCode || (units.length > 0 ? units[0].code : "PCS"),
    });
    setEditingId(null);
    setEditingRecord(null);
    if (onClose) onClose();
  }, [items, units, isProductPriceWfEnabled, onClose]);

  // マスタが読めたら、最初の1回だけ既定の品目・単位を入れる(以前の loadLookups と同じ内容)
  useEffect(() => {
    if (defaultsAppliedRef.current || !itemData || !unitData) return;
    defaultsAppliedRef.current = true;
    if (itemData.length > 0) {
      const defaultItem = itemData[0];
      setFormData((prev) => ({
        ...prev,
        itemId: defaultItem.id,
        unitCode: defaultItem.baseUnitCode || prev.unitCode,
      }));
    } else if (unitData.length > 0) {
      setFormData((prev) => ({ ...prev, unitCode: unitData[0].code }));
    }
  }, [itemData, unitData]);

  // 検索条件を反映した一覧取得
  const searchParams = new URLSearchParams();
  if (searchItemId) searchParams.append("itemId", searchItemId);
  if (searchPriceType) searchParams.append("priceType", searchPriceType);
  if (searchPartnerId) searchParams.append("partnerId", searchPartnerId);
  if (searchStatus) searchParams.append("status", searchStatus);

  const {
    items: prices,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    refetch: syncPrices,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  } = usePaginatedList<PriceRecord>(
    `/api/product-prices?${searchParams.toString()}`,
    {
      paginationEnabled,
      enabled: !paginationSettingLoading,
      cachePreset: "master",
    },
  );

  const handleEditSelect = useCallback((p: PriceRecord) => {
    setEditingId(p.id);
    setEditingRecord(p);
    setFormData({
      id: p.id,
      itemId: p.itemId,
      priceType: p.priceType,
      partnerId: p.partnerId || "",
      minQuantity: p.minQuantity,
      unitPrice: p.unitPrice,
      unitCode: p.unitCode,
      status: p.status || "active",
    });
  }, []);

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (editingId && !canUpdate) return;
    if (!editingId && !canCreate) return;
    if (isSubmitting) return;

    setError("");
    setMessage("");
    if (onError) onError("");
    if (onSuccess) onSuccess("");

    if (!formData.itemId) {
      const errMsg = "対象品目を選択してください";
      setError(errMsg);
      if (onError) onError(errMsg);
      return false;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        itemId: formData.itemId,
        priceType: formData.priceType,
        partnerId: formData.partnerId || null,
        minQuantity: Number(formData.minQuantity),
        unitPrice: Number(formData.unitPrice),
        unitCode: formData.unitCode,
      };

      if (isProductPriceWfEnabled) {
        // 承認機能有効時は、まずマスタ本体へ「仮登録(temporary)」状態として
        // 先行して直接書き込み・更新を行う(取引先・単位等と同じ二段階方式)。
        // 変更申請時は変更後の値を本体に書き込んではいけないため、既存レコードの値を
        // そのまま使い、statusだけをtemporary(ロック)にして送信する。
        // 承認申請の前に上書きされる前の行の状態(ステータスの選択は承認機能有効時は変更不可なので読み込んだ値)
        const previousStatus = formData.status;
        // 仮登録のまま一度も承認されていない既存行は REGISTER で申請する(それ以外は UPDATE)
        // 単価設定の承認ではsnapshotは適用されないため、REGISTER の時は編集値を先行書き込みする
        const isRegistration =
          !editingId || shouldUseRegisterRequest(previousStatus, latestRequest);

        const preSaveBody =
          editingId && !isRegistration
            ? {
                itemId: editingRecord?.itemId ?? payload.itemId,
                priceType: editingRecord?.priceType ?? payload.priceType,
                partnerId: editingRecord?.partnerId ?? null,
                minQuantity: editingRecord?.minQuantity ?? payload.minQuantity,
                unitPrice: editingRecord?.unitPrice ?? payload.unitPrice,
                unitCode: editingRecord?.unitCode ?? payload.unitCode,
                status: "temporary" as const,
              }
            : {
                ...payload,
                status: "temporary" as const,
              };

        // 既存の行は更新の権限で PUT /:id(対象は path の id)、新規の行は登録の権限で POST /register に仮登録する
        let targetId: string;
        if (editingId) {
          await apiFetch(`/api/product-prices/${editingId}`, {
            method: "PUT",
            json: preSaveBody,
            defaultErrorMessage: "マスタ本体への一時保存(仮登録)に失敗しました",
          });
          targetId = editingId;
        } else {
          // 商品単価のIDはサーバー側で自動採番されるため(他マスタのようにユーザー入力の
          // codeを事前に確定できない)、仮登録レスポンスのidを承認申請のtargetIdとして使う。
          const preSaveResult = await apiFetch<{ id: string }>(
            "/api/product-prices/register",
            {
              method: "POST",
              json: preSaveBody,
              defaultErrorMessage: "マスタ本体への一時保存(仮登録)に失敗しました",
            },
          );
          targetId = preSaveResult.id;
        }

        const workflowPayload = {
          ...payload,
          id: targetId,
          status: isRegistration ? "active" : formData.status,
          // 既存行の申請では、差戻し・取消時に行を戻すため申請前の状態を持たせる(新規行は対象外)
          ...(editingId ? { previousStatus } : {}),
        };

        await apiFetch("/api/approvals/request-update", {
          method: "POST",
          json: {
            targetType: "master_prices",
            targetId,
            requestType: isRegistration ? "REGISTER" : "UPDATE",
            payload: workflowPayload,
            applicantDepartmentSurrogateId,
            comment: isRegistration
              ? `品目単価 新規登録申請`
              : `品目単価[${editingId}] 情報変更申請`,
          },
          defaultErrorMessage: "承認の申請に失敗しました",
        });

        setMessage(
          editingId
            ? "単価設定の変更承認をワークフローへ申請しました(承認待ちロック)"
            : "単価設定を仮登録し、承認を申請しました(承認待ち)",
        );
      } else {
        const finalPayload = {
          ...payload,
          status: formData.status,
        };

        // 既存の行の編集は更新の権限で PUT /:id、新規の行の登録は登録の権限で POST /register
        if (editingId) {
          await apiFetch(`/api/product-prices/${editingId}`, {
            method: "PUT",
            json: finalPayload,
            defaultErrorMessage: "登録に失敗しました",
          });
        } else {
          await apiFetch("/api/product-prices/register", {
            method: "POST",
            json: finalPayload,
            defaultErrorMessage: "登録に失敗しました",
          });
        }

        setMessage(
          editingId
            ? "契約単価および適用最小数量を正常に上書き修正しました"
            : "新しい契約個別単価を設定しました",
        );
      }

      handleCloseForm();
      await syncPrices();
      return true;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "処理エラー";
      setError(errMsg);
      if (onError) onError(errMsg);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const { download: downloadCsv } = useCsvDownload({
    fileNamePrefix: "product_prices_master",
    onError: () => setError("CSVダウンロード失敗"),
  });
  const handleDownloadCsv = async () => {
    if (!canCreate && !canUpdate) return;
    await downloadCsv(`/api/product-prices/csv-download?${searchParams.toString()}`);
  };

  // CSV 取込はサーバーと同じく登録の権限で行う(他のマスタと同じ。以前は更新の権限も求めていて、登録の権限だけでは押しても何も起きなかった)
  const handleImportCsvFile = async (file: File) => {
    if (!canCreate) return;
    const formDataObj = new FormData();
    formDataObj.append("file", file);
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message: string }>(
        "/api/product-prices/bulk-register",
        { method: "POST", body: formDataObj },
      );
      setMessage(data.message);
      if (onSuccess) onSuccess(data.message);
      await syncPrices();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "インポートに失敗しました";
      setError(errMsg);
      if (onError) onError(errMsg);
    }
  };

  const { handleDeletePrice, handleSuspendPrice } = usePriceRowActions({
    canUpdate,
    canDelete,
    isProductPriceWfEnabled,
    applicantDepartmentSurrogateId,
    editingId,
    isSubmitting,
    setIsSubmitting,
    setMessage,
    setError,
    onError,
    handleCloseForm,
    syncPrices,
    confirm,
  });

  const handleClearFilters = useCallback(() => {
    setSearchItemId("");
    setSearchPriceType("");
    setSearchPartnerId("");
    setSearchStatus("");
  }, []);

  return {
    prices,
    items,
    partners,
    units,
    formData,
    editingId,
    isPriceCurrentlyLocked,
    isSubmitting,
    searchItemId,
    setSearchItemId,
    searchPriceType,
    setSearchPriceType,
    searchPartnerId,
    setSearchPartnerId,
    searchStatus,
    setSearchStatus,
    message,
    error,
    applicantDepartmentSurrogateId,
    setApplicantDepartmentSurrogateId,
    handleInputChange,
    handleCloseForm,
    handleEditSelect,
    handleSubmit,
    handleDownloadCsv,
    handleImportCsvFile,
    handleDeletePrice,
    handleSuspendPrice,
    handleClearFilters,
    paginationEnabled,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  };
}
