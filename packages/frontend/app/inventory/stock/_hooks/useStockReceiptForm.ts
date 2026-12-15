"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { PickerRow } from "../../../_shared/ui/DocumentPickerList";
import { matchProductByScanCode } from "../../../_shared/product-scan-code";
import {
  LocationRecord,
  PartnerRecord,
  ProductRecord,
  ReceiptItemRecord,
  ReceiptLineDraft,
  WarehouseRecord,
} from "../_types";
import type { ApplicantDepartmentOption } from "../../../types";
import { todayJst } from "shared/date/jst-date";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import {
  LOCATIONS_URL,
  PARTNERS_URL,
  PRODUCTS_URL,
  WAREHOUSES_URL,
  useDocumentRead,
  useMasterRead,
} from "../../_data/inventory-swr";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

const NO_LOCATIONS: LocationRecord[] = [];
const NO_WAREHOUSES: WarehouseRecord[] = [];
const NO_PRODUCTS: ProductRecord[] = [];
const NO_PARTNERS: PartnerRecord[] = [];
const NO_ORDER_ITEMS: PurchaseOrderItemOption[] = [];

export interface ReceiptEditTarget {
  headerId: string;
  items: ReceiptItemRecord[];
  // Item9: 発注紐付けの復元用(任意、未指定時は既存挙動どおりnull扱い)
  orderId?: string | null;
  // 新規要望(2026-09-23): 倉庫間移動。仕入先の代わりに移動元倉庫が設定されている場合がある
  sourceWarehouseId?: string | null;
  // BUG-070: 仕入先の復元用(再申請の保存でヘッダーの仕入先が上書きされるため)
  partnerId?: string | null;
}

// 選んだ入荷指示の詳細(表示と発注の判別に使う)
interface ReceiptInstructionHeaderOption {
  id: string;
  partnerId: string | null;
  // 発注から作られた指示の場合のみ設定される
  orderId: string | null;
}

// 選んだ発注の詳細(表示と仕入先の引き継ぎに使う)
interface PurchaseOrderDetailOption {
  id: string;
  title: string | null;
  partnerId: string | null;
}

interface ReceiptInstructionItemOption {
  id: string;
  itemId: string;
  lotNumber: string;
  instructedQuantity: number;
  accountCode: string;
  // BUG-071: 発注から作った入荷指示の明細の元の発注明細
  orderItemId?: string | null;
}

interface PurchaseOrderItemOption {
  orderItemId: string;
  itemId: string | null;
  itemName: string | null;
  remainingQuantity: number;
}

// Item6 Phase6-4: 自社倉庫の入庫(/inventory/stock)と外部倉庫の実績入力(/inventory/instructions)の
// 両方でこのフォームを共有する。warehouseTypeで倉庫選択肢を絞り込む。
// 仕入先・入荷指示・発注の紐付け(消込)は倉庫種別を問わず入力できる(仕入先は BUG-070 から)
export function useStockReceiptForm(
  onSuccess: (message: string) => void,
  editTarget?: ReceiptEditTarget | null,
  warehouseType: "INTERNAL" | "EXTERNAL" = "INTERNAL",
  departments: ApplicantDepartmentOption[] = [],
) {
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

  // マスタ・消込対象の一覧は SWR で読む(マスタは5分・消込対象の一覧は短いキャッシュ)
  const { data: locationData, error: locationError, mutate: mutateLocation } = useMasterRead<LocationRecord[]>(LOCATIONS_URL);
  const { data: warehouseData, error: warehouseError, mutate: mutateWarehouse } = useMasterRead<WarehouseRecord[]>(WAREHOUSES_URL);
  const { data: productData, error: productError, mutate: mutateProduct } = useMasterRead<ProductRecord[]>(PRODUCTS_URL);
  const { data: partnerData, error: partnerError, mutate: mutatePartner } = useMasterRead<PartnerRecord[]>(PARTNERS_URL);

  // 自社倉庫スキャンUIには外部倉庫を選択肢に出さない(逆にEXTERNAL指定時は外部倉庫のみ選択肢にする)。
  // ロケーションはwarehouseId経由でしか倉庫区分を判定できないため、warehousesと同様に絞り込む
  const allWarehouses = warehouseData ?? NO_WAREHOUSES;
  const warehouses = useMemo(
    () => allWarehouses.filter((w) => w.warehouseType === warehouseType),
    [allWarehouses, warehouseType],
  );
  const locations = useMemo(() => {
    const typedWarehouseIds = new Set(warehouses.map((w) => w.id));
    return (locationData ?? NO_LOCATIONS).filter((l) => typedWarehouseIds.has(l.warehouseId));
  }, [locationData, warehouses]);
  const products = productData ?? NO_PRODUCTS;
  // BUG-070: 仕入先は倉庫種別を問わず選べる(自社倉庫の入庫でも検収・仕入計上の対象にするため)
  const partners = useMemo(
    () => (partnerData ?? NO_PARTNERS).filter((p) => p.type === "SUPPLIER" || p.type === "BOTH"),
    [partnerData],
  );

  const [selectedLocation, setSelectedLocation] = useState<LocationRecord | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<ProductRecord | null>(null);
  const [lotNumber, setLotNumber] = useState("");
  const [quantity, setQuantity] = useState("");
  const [inspectionStatus, setInspectionStatus] = useState("PASSED");
  const [inspectionMemo, setInspectionMemo] = useState("");
  const [lines, setLines] = useState<ReceiptLineDraft[]>([]);
  // Item6 Phase6-4: 仕入先(任意)。BUG-070: 自社倉庫の入庫でも入力できる(発注を選んだ場合は発注の仕入先)
  const [partnerId, setPartnerIdState] = useState("");
  // 新規要望(2026-09-23): 倉庫間移動の移動元倉庫(任意、仕入先と排他)
  const [sourceWarehouseId, setSourceWarehouseIdState] = useState("");
  // 仕入先/移動元倉庫は排他選択(一方を選ぶと他方は自動でクリアする)
  const setPartnerId = useCallback((value: string) => {
    setPartnerIdState(value);
    if (value) setSourceWarehouseIdState("");
  }, []);
  const setSourceWarehouseId = useCallback((value: string) => {
    setSourceWarehouseIdState(value);
    if (value) setPartnerIdState("");
  }, []);
  // Item6 Phase6-4: 消込対象の入荷指示(任意)。指定すると指示側の充足状況が更新される。
  // 自社倉庫の入庫でも選択可能(ユーザー要望により指示の発行元(外部倉庫)を問わず選べる)
  const [instructionItems, setInstructionItems] = useState<ReceiptInstructionItemOption[]>([]);
  const [receiptInstructionId, setReceiptInstructionId] = useState("");
  // BUG-162: 選んでいる入荷指示の詳細(取引先・元の発注の表示に使う)。選んだ時に読む(下の effect)
  const [receiptInstructionHeader, setReceiptInstructionHeader] = useState<ReceiptInstructionHeaderOption | null>(null);
  // Item9: 「発注から選ぶ」(発注→入荷の消込連携)。倉庫種別を問わず選べる(receiptInstructionIdと同じ方針)
  const [orderId, setOrderIdState] = useState("");
  const [selectedOrderItemId, setSelectedOrderItemId] = useState<string | null>(null);
  // BUG-070: 発注を選んだら、仕入先を発注の仕入先にする(移動元倉庫は排他のためクリアされる)。
  // 仕入先は発注の詳細から取る。選び直した後に前の発注の応答が届いても、仕入先を上書きしない
  const latestPickedOrderId = useRef("");
  const setOrderId = useCallback(
    (value: string) => {
      setOrderIdState(value);
      latestPickedOrderId.current = value;
      if (!value) return;
      void apiFetch<PurchaseOrderDetailOption>(`/api/purchase-orders/${encodeURIComponent(value)}`)
        .then((order) => {
          if (latestPickedOrderId.current === value && order.partnerId) setPartnerId(order.partnerId);
        })
        .catch(() => {
          // 仕入先が取れなくても、発注の選択は続けられる(仕入先は手で選べる)
        });
    },
    [setPartnerId],
  );
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const confirm = useConfirm();



  // 修正して再提出: editTargetが指定された場合、マスタ読込完了後に元の明細をlinesへ復元する
  useEffect(() => {
    if (!editTarget) return;
    if (locations.length === 0 || products.length === 0 || warehouses.length === 0) return;
    void (async () => {
      setOrderIdState(editTarget.orderId || "");
      // 新規要望(2026-09-23): 倉庫間移動の移動元倉庫を復元する
      setSourceWarehouseIdState(editTarget.sourceWarehouseId || "");
      // BUG-070: 仕入先を復元する
      setPartnerIdState(editTarget.partnerId || "");
      setLines(
        editTarget.items.map((item) => {
          const location = locations.find((l) => l.id === item.locationId);
          const product = products.find((p) => p.id === item.itemId);
          const warehouse = warehouses.find((w) => w.id === item.warehouseId);
          return {
            key: crypto.randomUUID(),
            itemId: item.itemId,
            itemName: product?.name || item.itemId,
            warehouseId: item.warehouseId,
            warehouseName: warehouse?.name || item.warehouseId,
            locationId: item.locationId,
            locationName: location?.name || item.locationId,
            lotNumber: item.lotNumber,
            quantity: item.receivedQuantity,
            inspectionStatus: item.inspectionStatus || "PASSED",
            inspectionMemo: "",
            orderItemId: item.orderItemId || null,
          };
        }),
      );
    })();
  }, [editTarget, locations, products, warehouses]);

  // Item6 消込データ引渡し: 消込対象の入荷指示を選ぶと、その明細(品目・ロット・数量・勘定科目)を
  // 取得しておき、applyInstructionItemでワンクリック入力欄へ反映できるようにする
  useEffect(() => {
    void (async () => {
      if (!receiptInstructionId) {
        setInstructionItems([]);
        setReceiptInstructionHeader(null);
        return;
      }
      try {
        const detail = await apiFetch<{
          header?: { partnerId: string; orderId?: string | null };
          items: ReceiptInstructionItemOption[];
        }>(`/api/receipt-instructions/${receiptInstructionId}`);
        setInstructionItems(detail.items);
        setReceiptInstructionHeader({
          id: receiptInstructionId,
          partnerId: detail.header?.partnerId ?? null,
          orderId: detail.header?.orderId ?? null,
        });
        // BUG-071: 発注から作った入荷指示なら、発注を引き継ぐ(入庫を発注の入荷済数量に数えるため)。
        // 入荷指示の仕入先は発注の仕入先と同じ(作成時に検証している)
        if (detail.header?.orderId) {
          latestPickedOrderId.current = detail.header.orderId;
          setOrderIdState(detail.header.orderId);
          setPartnerId(detail.header.partnerId);
        }
      } catch {
        setInstructionItems([]);
        setReceiptInstructionHeader(null);
      }
    })();
  }, [receiptInstructionId, setPartnerId]);

  const applyInstructionItem = useCallback(
    (item: ReceiptInstructionItemOption) => {
      const product = products.find((p) => p.id === item.itemId);
      if (product) setSelectedProduct(product);
      setLotNumber(item.lotNumber === "NONE" ? "" : item.lotNumber);
      setQuantity(String(item.instructedQuantity));
      // BUG-071: 発注から作った明細なら、発注明細と紐づける
      setSelectedOrderItemId(item.orderItemId || null);
    },
    [products],
  );

  // Item9: 消込対象の発注を選ぶと、その明細(品目・残数量)を取得しておき、applyOrderItemで
  // ワンクリック入力欄へ反映できるようにする(消込対象の入荷指示と同じパターン)
  const { data: receiptProgress } = useDocumentRead<PurchaseOrderItemOption[]>(
    orderId ? `/api/purchase-orders/${orderId}/receipt-progress` : null,
  );
  const orderItems = useMemo(
    () => (receiptProgress ?? NO_ORDER_ITEMS).filter((i) => i.remainingQuantity > 0),
    [receiptProgress],
  );
  // BUG-162: 選んでいる発注・入荷指示の表示(番号・件名・取引先名・元の発注)。件名・取引先名は詳細の API で補う。
  // 取れなければ番号だけを出す
  const { data: orderDetail } = useDocumentRead<PurchaseOrderDetailOption>(
    orderId ? `/api/purchase-orders/${encodeURIComponent(orderId)}` : null,
  );
  const orderRow: PickerRow | null = orderId
    ? {
        id: orderId,
        title: orderDetail?.id === orderId ? orderDetail.title : null,
        partnerId: orderDetail?.id === orderId ? orderDetail.partnerId : null,
      }
    : null;
  const receiptInstructionLoaded = receiptInstructionHeader?.id === receiptInstructionId;
  const receiptInstructionRow: PickerRow | null = receiptInstructionId
    ? {
        id: receiptInstructionId,
        partnerId: receiptInstructionLoaded ? receiptInstructionHeader?.partnerId : null,
        note:
          receiptInstructionLoaded && receiptInstructionHeader?.orderId
            ? `発注 ${receiptInstructionHeader.orderId}`
            : null,
      }
    : null;

  const applyOrderItem = useCallback(
    (item: PurchaseOrderItemOption) => {
      const product = products.find((p) => p.id === item.itemId);
      if (product) setSelectedProduct(product);
      setQuantity(String(item.remainingQuantity));
      setSelectedOrderItemId(item.orderItemId);
    },
    [products],
  );

  const findProductByBarcode = useCallback(
    (code: string) => matchProductByScanCode(products, code),
    [products],
  );

  const findLocationById = useCallback(
    (code: string) => locations.find((l) => l.id === code) || null,
    [locations],
  );

  const addLine = useCallback(() => {
    setError("");
    if (!selectedLocation) {
      setError("ロケーションを選択してください");
      return;
    }
    if (!selectedProduct) {
      setError("品目を選択してください");
      return;
    }
    const qty = Number(quantity);
    if (!qty || qty <= 0) {
      setError("数量は0より大きい値を入力してください");
      return;
    }
    const warehouse = warehouses.find((w) => w.id === selectedLocation.warehouseId);
    // BUG-071: 発注明細との紐づけ。明細のボタンで選んだ発注明細が別の品目なら使わない。
    // ボタンを使わずに品目を選んだ場合も、選んだ発注に同じ品目の明細が1つだけあれば紐づける
    const selectedOrderItem = orderItems.find((o) => o.orderItemId === selectedOrderItemId);
    const sameItemOrderItems = orderItems.filter((o) => o.itemId === selectedProduct.id);
    const orderItemId =
      selectedOrderItemId && (!selectedOrderItem || selectedOrderItem.itemId === selectedProduct.id)
        ? selectedOrderItemId
        : orderId && sameItemOrderItems.length === 1
          ? sameItemOrderItems[0].orderItemId
          : null;
    setLines((prev) => [
      ...prev,
      {
        key: crypto.randomUUID(),
        itemId: selectedProduct.id,
        itemName: selectedProduct.name,
        warehouseId: selectedLocation.warehouseId,
        warehouseName: warehouse?.name || selectedLocation.warehouseId,
        locationId: selectedLocation.id,
        locationName: selectedLocation.name,
        lotNumber: lotNumber || "NONE",
        quantity: qty,
        inspectionStatus,
        inspectionMemo,
        orderItemId,
      },
    ]);
    setSelectedProduct(null);
    setQuantity("");
    setLotNumber("");
    setInspectionStatus("PASSED");
    setInspectionMemo("");
    setSelectedOrderItemId(null);
  }, [
    selectedLocation,
    selectedProduct,
    quantity,
    lotNumber,
    inspectionStatus,
    inspectionMemo,
    warehouses,
    selectedOrderItemId,
    orderItems,
    orderId,
  ]);

  const removeLine = useCallback((key: string) => {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }, []);

  // 修正して再提出時、事前に復元された明細行の数量をその場で修正できるようにする
  // (削除して数量入力欄から再度追加し直さないと編集できないのは分かりにくいため)
  const updateLineQuantity = useCallback((key: string, quantity: number) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, quantity } : l)));
  }, []);

  const submit = useCallback(async () => {
    setError("");
    if (lines.length === 0) {
      setError("明細を1件以上追加してください");
      return;
    }
    // BUG-079: 発注を選んでいるのに発注明細と紐づかない明細(発注の明細のボタン・入荷指示の明細のボタンを使わず、発注に同じ品目が
    // 無いか複数ある)は、発注の入荷済数量に数えられない(仕入の「発注から選択」で計上できない)ため、確定の前に確かめる
    const unlinked = orderId ? lines.filter((l) => !l.orderItemId) : [];
    if (
      unlinked.length > 0 &&
      !(await confirm(
        `発注[${orderId}]の明細と紐づかない明細があります(${unlinked.map((l) => l.itemName || l.itemId).join("・")})。` +
          "この明細は発注の入荷済数量に数えられず、仕入の「発注から選択」で計上できません。このまま確定しますか？" +
          "(紐づける場合は、明細を削除して、発注の明細のボタンから追加し直してください)",
        { confirmLabel: "このまま確定する" },
      ))
    ) {
      return;
    }
    setSubmitting(true);
    try {
      const url = editTarget ? `/api/stock-receipts/${editTarget.headerId}` : "/api/stock-receipts/register";
      const defaultErrorMessage = editTarget ? "入庫の修正・再申請に失敗しました" : "入庫確定に失敗しました";
      const result = await apiFetch<{ message: string }>(url, {
        method: editTarget ? "PUT" : "POST",
        json: {
          receivedDate: todayJst(),
          items: lines.map((l) => ({
            itemId: l.itemId,
            warehouseId: l.warehouseId,
            locationId: l.locationId,
            lotNumber: l.lotNumber,
            quantity: l.quantity,
            inspectionStatus: l.inspectionStatus,
            ...(l.inspectionMemo ? { inspectionMemo: l.inspectionMemo } : {}),
            orderItemId: l.orderItemId || null,
          })),
          // Item6 消込データ引渡し: 指示との紐付け(消込)は倉庫種別を問わず送る。
          // 仕入先は引き続き外部倉庫実績入力でのみ入力させる
          receiptInstructionId: receiptInstructionId || null,
          // Item9: 発注→入荷の消込連携(倉庫種別を問わず送る、消込対象の入荷指示と同じ方針)
          orderId: orderId || null,
          applicantDepartmentSurrogateId,
          // BUG-070: 仕入先は倉庫種別を問わず送る(発注を選んだ場合は発注の仕入先が入っている)
          partnerId: partnerId || null,
          // 新規要望(2026-09-23): 倉庫間移動の移動元倉庫(仕入先と排他、倉庫種別を問わず送る)
          sourceWarehouseId: sourceWarehouseId || null,
        },
        defaultErrorMessage,
      });
      setLines([]);
      setPartnerId("");
      setSourceWarehouseId("");
      setReceiptInstructionId("");
      setOrderId("");
      onSuccess(result.message);
    } catch (err: unknown) {
      const fallback = editTarget ? "入庫の修正・再申請に失敗しました" : "入庫確定に失敗しました";
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setSubmitting(false);
    }
  }, [
    lines,
    onSuccess,
    editTarget,
    partnerId,
    sourceWarehouseId,
    receiptInstructionId,
    orderId,
    applicantDepartmentSurrogateId,
    setPartnerId,
    setSourceWarehouseId,
    setOrderId,
    confirm,
  ]);

  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "ロケーションマスタ", error: locationError, retry: mutateLocation },
    { label: "倉庫マスタ", error: warehouseError, retry: mutateWarehouse },
    { label: "品目マスタ", error: productError, retry: mutateProduct },
    { label: "取引先マスタ", error: partnerError, retry: mutatePartner },
  ]);

  return {
    masterLoadFailures,
    locations,
    warehouses,
    allWarehouses,
    products,
    partners,
    receiptInstructionHeader,
    receiptInstructionRow,
    applicantDepartmentSurrogateId,
    setApplicantDepartmentSurrogateId,
    partnerId,
    setPartnerId,
    sourceWarehouseId,
    setSourceWarehouseId,
    receiptInstructionId,
    setReceiptInstructionId,
    instructionItems,
    applyInstructionItem,
    orderRow,
    orderId,
    setOrderId,
    orderItems,
    applyOrderItem,
    selectedLocation,
    setSelectedLocation,
    selectedProduct,
    setSelectedProduct,
    lotNumber,
    setLotNumber,
    quantity,
    setQuantity,
    inspectionStatus,
    setInspectionStatus,
    inspectionMemo,
    setInspectionMemo,
    lines,
    addLine,
    removeLine,
    updateLineQuantity,
    submit,
    submitting,
    error,
    setError,
    findProductByBarcode,
    findLocationById,
  };
}
