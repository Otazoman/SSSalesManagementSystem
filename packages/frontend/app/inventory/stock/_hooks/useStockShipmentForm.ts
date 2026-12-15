"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { matchProductByScanCode } from "../../../_shared/product-scan-code";
import type { PickerRow } from "../../../_shared/ui/DocumentPickerList";
import {
  LocationRecord,
  PartnerRecord,
  ProductRecord,
  ShipmentItemRecord,
  ShipmentLineDraft,
  StockRecord,
  WarehouseRecord,
} from "../_types";
import type { ApplicantDepartmentOption } from "../../../types";
import { todayJst } from "shared/date/jst-date";
import {
  LOCATIONS_URL,
  PARTNERS_URL,
  PRODUCTS_URL,
  WAREHOUSES_URL,
  errorMessage,
  useDocumentRead,
  useMasterRead,
  useReportLoadError,
} from "../../_data/inventory-swr";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";

const NO_LOCATIONS: LocationRecord[] = [];
const NO_WAREHOUSES: WarehouseRecord[] = [];
const NO_PRODUCTS: ProductRecord[] = [];
const NO_PARTNERS: PartnerRecord[] = [];
const NO_STOCKS: StockRecord[] = [];
const NO_ORDER_ITEMS: SalesOrderItemOption[] = [];

export interface ShipmentEditTarget {
  headerId: string;
  items: ShipmentItemRecord[];
  partnerId: string | null;
  // 新規要望(2026-09-23): 倉庫間移動。得意先の代わりに移動先倉庫が設定されている場合がある
  destinationWarehouseId?: string | null;
}

// 選んだ出荷指示の詳細(表示と受注の判別に使う)
interface ShipmentInstructionHeaderOption {
  id: string;
  partnerId: string | null;
  // Item7残課題6: 受注から作成された場合のみ設定される(単独作成の場合はnull)。
  // 実績入力時に「どの受注の消込か」を判別できるようにするため
  salesOrderId: string | null;
}

interface ShipmentInstructionItemOption {
  id: string;
  itemId: string;
  lotNumber: string;
  instructedQuantity: number;
  accountCode: string;
  // Item7残課題6: この明細が受注に紐づく出荷指示のものであれば設定される(単独作成の場合はnull)。
  // 実績反映時にこれを引き継がないと、受注紐付きの出荷指示から作成した実績が単独出庫扱いに
  // なってしまう(消込・納品書の受注番号転記が効かなくなる不具合があったため追加)
  salesOrderItemId: string | null;
}

// 選んだ受注の詳細(表示に使う。件名・取引先名)
interface SalesOrderDetailOption {
  id: string;
  title: string | null;
  partnerId: string | null;
}

interface SalesOrderItemOption {
  salesOrderItemId: string;
  itemId: string | null;
  itemName: string | null;
  remainingQuantity: number;
  isDirectShipment?: boolean;
}

// Item6 Phase6-4: 自社倉庫の出庫(/inventory/stock)と外部倉庫の実績入力(/inventory/instructions)の
// 両方でこのフォームを共有する。warehouseTypeで倉庫選択肢を絞り込み、EXTERNALの場合のみ
// 出荷指示の紐付け(消込)入力を追加で有効にする
export function useStockShipmentForm(
  onSuccess: (message: string) => void,
  editTarget?: ShipmentEditTarget | null,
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

  // マスタ・在庫・消込対象の一覧は SWR で読む(マスタは5分・在庫と消込対象の一覧は短いキャッシュ)
  const { data: locationData, error: locationError, mutate: mutateLocation } = useMasterRead<LocationRecord[]>(LOCATIONS_URL);
  const { data: warehouseData, error: warehouseError, mutate: mutateWarehouse } = useMasterRead<WarehouseRecord[]>(WAREHOUSES_URL);
  const { data: productData, error: productError, mutate: mutateProduct } = useMasterRead<ProductRecord[]>(PRODUCTS_URL);
  const { data: partnerData, error: partnerError, mutate: mutatePartner } = useMasterRead<PartnerRecord[]>(PARTNERS_URL);
  // 在庫は出庫の登録・修正の後に読み直す(reloadStocks)
  const { data: stockData, error: stockError, mutate: mutateStocks } = useDocumentRead<StockRecord[]>(
    "/api/stocks",
  );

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
  const stocks = stockData ?? NO_STOCKS;
  // 得意先(納品書の宛先)のみを選択肢にする
  const partners = useMemo(
    () => (partnerData ?? NO_PARTNERS).filter((p) => p.type === "CUSTOMER" || p.type === "BOTH"),
    [partnerData],
  );

  const [selectedLocation, setSelectedLocationState] = useState<LocationRecord | null>(null);
  const [selectedProduct, setSelectedProductState] = useState<ProductRecord | null>(null);
  // ロケーションに商品が1つだけのため自動で選んだ場合のみtrue(ユーザーが商品を選び直すとfalse)
  const [productAutoSelected, setProductAutoSelected] = useState(false);
  const [quantity, setQuantity] = useState("");
  const [lines, setLines] = useState<ShipmentLineDraft[]>([]);
  // Item6 Phase6-4: 得意先(任意)。設定すると出庫確定時に納品書・納品予定データが生成される
  const [partnerId, setPartnerIdState] = useState("");
  // 新規要望(2026-09-23): 倉庫間移動の移動先倉庫(任意、得意先と排他)
  const [destinationWarehouseId, setDestinationWarehouseIdState] = useState("");
  // 得意先/移動先倉庫は排他選択(一方を選ぶと他方は自動でクリアする)
  const setPartnerId = useCallback((value: string) => {
    setPartnerIdState(value);
    if (value) setDestinationWarehouseIdState("");
  }, []);
  const setDestinationWarehouseId = useCallback((value: string) => {
    setDestinationWarehouseIdState(value);
    if (value) setPartnerIdState("");
  }, []);
  // Item6 Phase6-4: 消込対象の出荷指示(任意)。指定すると指示側の充足状況が更新される。
  // 自社倉庫の出庫でも選択可能(ユーザー要望により指示の発行元(外部倉庫)を問わず選べる)
  const [instructionItems, setInstructionItems] = useState<ShipmentInstructionItemOption[]>([]);
  const [shipmentInstructionId, setShipmentInstructionId] = useState("");
  // Item9残課題: 出荷指示を経由しない手動スキャン出庫でも受注残と消込できるようにする
  // (useStockReceiptForm.tsの発注から選ぶ、と同じパターン)
  const [salesOrderId, setSalesOrderId] = useState("");
  const [pendingSalesOrderItemId, setPendingSalesOrderItemId] = useState<string | null>(null);
  // BUG-162: 選んでいる出荷指示の詳細(取引先・元の受注の表示に使う)。選んだ時に読む(下の effect)
  const [shipmentInstructionHeader, setShipmentInstructionHeader] = useState<ShipmentInstructionHeaderOption | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // 在庫の読み込みの失敗だけを、保存時のエラーと同じ欄に出す(マスタの失敗は MasterLoadErrorNotice で通知する)
  const loadError = errorMessage(stockError, "在庫情報の取得に失敗しました");
  useReportLoadError(loadError, setError);

  // 在庫を読み直す(出庫の登録・修正の後)。読み込みの失敗は呼び出し元の catch で扱う
  const reloadStocks = useCallback(
    () => mutateStocks(apiFetch<StockRecord[]>("/api/stocks"), { revalidate: false }),
    [mutateStocks],
  );


  // 修正して再提出: editTargetが指定された場合、マスタ読込完了後に元の明細をlinesへ復元する
  useEffect(() => {
    if (!editTarget) return;
    if (locations.length === 0 || products.length === 0) return;
    void (async () => {
      setLines(
        editTarget.items.map((item) => {
          const location = locations.find((l) => l.id === item.locationId);
          const product = products.find((p) => p.id === item.itemId);
          return {
            key: crypto.randomUUID(),
            locationId: item.locationId,
            locationName: location?.name || item.locationId,
            itemId: item.itemId,
            itemName: product?.name || item.itemId,
            quantity: item.shippedQuantity,
            lotNumber: item.lotNumber,
            qualityStatus: item.qualityStatus,
          };
        }),
      );
      setPartnerIdState(editTarget.partnerId || "");
      setDestinationWarehouseIdState(editTarget.destinationWarehouseId || "");
    })();
  }, [editTarget, locations, products]);

  // Item6 消込データ引渡し: 消込対象の出荷指示を選ぶと、その明細(品目・ロット・数量・勘定科目)を
  // 取得しておき、applyInstructionItemでワンクリック入力欄へ反映できるようにする。あわせて
  // 得意先も指示のものへ引き継ぐ(指示は特定の得意先向けに発行済みのため、実績側で異なる
  // 得意先が選ばれたままだと納品書の宛先が食い違ってしまう)
  useEffect(() => {
    void (async () => {
      if (!shipmentInstructionId) {
        setInstructionItems([]);
        setShipmentInstructionHeader(null);
        return;
      }
      try {
        const detail = await apiFetch<{
          header: { partnerId: string | null; salesOrderId?: string | null };
          items: ShipmentInstructionItemOption[];
        }>(`/api/shipment-instructions/${shipmentInstructionId}`);
        setInstructionItems(detail.items);
        setShipmentInstructionHeader({
          id: shipmentInstructionId,
          partnerId: detail.header.partnerId,
          salesOrderId: detail.header.salesOrderId ?? null,
        });
        if (detail.header.partnerId) setPartnerId(detail.header.partnerId);
      } catch {
        setInstructionItems([]);
        setShipmentInstructionHeader(null);
      }
    })();
  }, [shipmentInstructionId, setPartnerId]);

  // 商品を選ぶ(スキャン・手動選択・出荷指示/受注の明細)。ユーザーが選んだ商品は自動選択とは区別する
  const setSelectedProduct = useCallback((product: ProductRecord | null) => {
    setSelectedProductState(product);
    setProductAutoSelected(false);
  }, []);

  const applyInstructionItem = useCallback(
    (item: ShipmentInstructionItemOption) => {
      const product = products.find((p) => p.id === item.itemId);
      if (product) setSelectedProduct(product);
      setQuantity(String(item.instructedQuantity));
      setPendingSalesOrderItemId(item.salesOrderItemId);
    },
    [products, setSelectedProduct],
  );

  // Item9残課題: 消込対象の受注を選ぶと、その明細(品目・残数量)を取得しておき、applyOrderItemで
  // ワンクリック入力欄へ反映できるようにする(消込対象の出荷指示と同じパターン)
  const { data: shipmentProgress } = useDocumentRead<SalesOrderItemOption[]>(
    salesOrderId ? `/api/sales-orders/${salesOrderId}/shipment-progress` : null,
  );
  // BUG-109: 直送の明細は出庫の対象外
  const orderItems = useMemo(
    () =>
      (shipmentProgress ?? NO_ORDER_ITEMS).filter(
        (i) => i.remainingQuantity > 0 && !i.isDirectShipment,
      ),
    [shipmentProgress],
  );

  // BUG-162: 選んでいる受注・出荷指示の表示(番号・件名・取引先名・元の受注)。件名・取引先名は詳細の API で補う。
  // 取れなければ番号だけを出す
  const { data: salesOrderDetail } = useDocumentRead<SalesOrderDetailOption>(
    salesOrderId ? `/api/sales-orders/${encodeURIComponent(salesOrderId)}` : null,
  );
  const salesOrderRow: PickerRow | null = salesOrderId
    ? {
        id: salesOrderId,
        title: salesOrderDetail?.id === salesOrderId ? salesOrderDetail.title : null,
        partnerId: salesOrderDetail?.id === salesOrderId ? salesOrderDetail.partnerId : null,
      }
    : null;
  const shipmentInstructionLoaded = shipmentInstructionHeader?.id === shipmentInstructionId;
  const shipmentInstructionRow: PickerRow | null = shipmentInstructionId
    ? {
        id: shipmentInstructionId,
        partnerId: shipmentInstructionLoaded ? shipmentInstructionHeader?.partnerId : null,
        note:
          shipmentInstructionLoaded && shipmentInstructionHeader?.salesOrderId
            ? `受注 ${shipmentInstructionHeader.salesOrderId}`
            : null,
      }
    : null;

  const applyOrderItem = useCallback(
    (item: SalesOrderItemOption) => {
      const product = products.find((p) => p.id === item.itemId);
      if (product) setSelectedProduct(product);
      setQuantity(String(item.remainingQuantity));
      setPendingSalesOrderItemId(item.salesOrderItemId);
    },
    [products, setSelectedProduct],
  );

  const findLocationById = useCallback(
    (code: string) => locations.find((l) => l.id === code) || null,
    [locations],
  );

  const findProductByBarcode = useCallback(
    (code: string) => matchProductByScanCode(products, code),
    [products],
  );

  const stocksAtLocation = useCallback(
    (locationId: string) => stocks.filter((s) => s.locationId === locationId && s.quantity > 0),
    [stocks],
  );

  // ロケーション×商品バーコードの両方をスキャンさせ、一致するstocks行を一意に特定する
  // (1ロケーションに複数ロット/品質区分が同居する場合の取り違え防止)
  const matchedStock = useCallback(
    (locationId: string, itemId: string) =>
      stocksAtLocation(locationId).find((s) => s.itemId === itemId) || null,
    [stocksAtLocation],
  );

  // ロケーションを選ぶ(スキャン・手動選択)。そのロケーションに出庫可能な在庫の行が1つだけなら、
  // 商品スキャンを省いて数量の入力だけで出庫できるよう、その商品を自動で選ぶ。
  // 同じ商品でもロット・品質区分が違う行が複数ある場合は、従来どおり選ばせる(1行に限る)。
  // ユーザーが既に商品を選んでいる場合はその選択を尊重し、自動で選んだ商品だけを入れ替える/外す
  const setSelectedLocation = useCallback(
    (location: LocationRecord | null) => {
      setSelectedLocationState(location);
      if (!location) return;
      const rows = stocksAtLocation(location.id);
      if (rows.length === 1) {
        const product = products.find((p) => p.id === rows[0].itemId);
        if (product && (!selectedProduct || productAutoSelected)) {
          setSelectedProductState(product);
          setProductAutoSelected(true);
        }
      } else if (productAutoSelected) {
        setSelectedProductState(null);
        setProductAutoSelected(false);
      }
    },
    [stocksAtLocation, products, selectedProduct, productAutoSelected],
  );

  const addLine = useCallback(() => {
    setError("");
    if (!selectedLocation) {
      setError("ロケーションを選択してください");
      return;
    }
    if (!selectedProduct) {
      setError("品目バーコードを選択してください");
      return;
    }
    const qty = Number(quantity);
    if (!qty || qty <= 0) {
      setError("数量は0より大きい値を入力してください");
      return;
    }
    const stock = matchedStock(selectedLocation.id, selectedProduct.id);
    if (!stock) {
      setError("このロケーションに、指定した品目の出庫可能な在庫がありません");
      return;
    }
    setLines((prev) => [
      ...prev,
      {
        key: crypto.randomUUID(),
        locationId: selectedLocation.id,
        locationName: selectedLocation.name,
        itemId: selectedProduct.id,
        itemName: selectedProduct.name,
        quantity: qty,
        lotNumber: stock.lotNumber,
        qualityStatus: stock.qualityStatus,
        salesOrderItemId: pendingSalesOrderItemId,
      },
    ]);
    setQuantity("");
    setSelectedProduct(null);
    setPendingSalesOrderItemId(null);
  }, [selectedLocation, selectedProduct, quantity, matchedStock, pendingSalesOrderItemId, setSelectedProduct]);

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
    setSubmitting(true);
    try {
      const url = editTarget ? `/api/stock-shipments/${editTarget.headerId}` : "/api/stock-shipments/register";
      const defaultErrorMessage = editTarget ? "出庫の修正・再申請に失敗しました" : "出庫確定に失敗しました";
      const result = await apiFetch<{ message: string }>(url, {
        method: editTarget ? "PUT" : "POST",
        json: {
          shippedDate: todayJst(),
          items: lines.map((l) => ({
            locationId: l.locationId,
            itemId: l.itemId,
            quantity: l.quantity,
            ...(l.lotNumber ? { lotNumber: l.lotNumber } : {}),
            ...(l.qualityStatus ? { qualityStatus: l.qualityStatus } : {}),
            ...(l.salesOrderItemId ? { salesOrderItemId: l.salesOrderItemId } : {}),
          })),
          partnerId: partnerId || null,
          // 新規要望(2026-09-23): 倉庫間移動の移動先倉庫(得意先と排他)
          destinationWarehouseId: destinationWarehouseId || null,
          // Item6 消込データ引渡し: 指示との紐付け(消込)は倉庫種別を問わず送る
          shipmentInstructionId: shipmentInstructionId || null,
          applicantDepartmentSurrogateId,
        },
        defaultErrorMessage,
      });
      setLines([]);
      setPartnerId("");
      setDestinationWarehouseId("");
      setShipmentInstructionId("");
      await reloadStocks();
      onSuccess(result.message);
    } catch (err: unknown) {
      const fallback = editTarget ? "出庫の修正・再申請に失敗しました" : "出庫確定に失敗しました";
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setSubmitting(false);
    }
  }, [
    lines,
    onSuccess,
    reloadStocks,
    editTarget,
    partnerId,
    destinationWarehouseId,
    shipmentInstructionId,
    applicantDepartmentSurrogateId,
    setPartnerId,
    setDestinationWarehouseId,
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
    shipmentInstructionHeader,
    salesOrderRow,
    shipmentInstructionRow,
    applicantDepartmentSurrogateId,
    setApplicantDepartmentSurrogateId,
    partnerId,
    setPartnerId,
    destinationWarehouseId,
    setDestinationWarehouseId,
    shipmentInstructionId,
    setShipmentInstructionId,
    instructionItems,
    applyInstructionItem,
    salesOrderId,
    setSalesOrderId,
    orderItems,
    applyOrderItem,
    selectedLocation,
    setSelectedLocation,
    selectedProduct,
    setSelectedProduct,
    productAutoSelected,
    quantity,
    setQuantity,
    lines,
    addLine,
    removeLine,
    updateLineQuantity,
    submit,
    submitting,
    error,
    setError,
    findLocationById,
    findProductByBarcode,
    stocksAtLocation,
    matchedStock,
  };
}
