import { useEffect, useRef } from "react";
import { useCompanySettingsData } from "../../../_shared/data/use-company-settings-data";
import {
  OrderRecord,
  UserOption,
  OrderItem,
  OrderAttachment,
} from "../_types";
import { todayJst } from "shared/date/jst-date";
import { requestMasterRowsByIds } from "../../../_shared/hooks/master-row-batch";
import { PRODUCT_BY_IDS_PATH } from "../../../_shared/hooks/use-master-names";
import { OrderFormCompany } from "./useOrderFormCompany";
import { OrderFormHeader } from "./useOrderFormHeader";
import { OrderFormItems, toItemDeliveryDate } from "./useOrderFormItems";
import { OrderFormAttachments } from "./useOrderFormAttachments";
import { OrderFormPartnerLinks } from "./useOrderFormPartnerLinks";

interface UseOrderFormInitialDataProps {
  editingId: string | null;
  initialData?: Partial<OrderRecord> | null;
  userMaster: UserOption[];
  currentUserEmployeeNumber?: string;
  header: OrderFormHeader;
  items: OrderFormItems;
  attachments: OrderFormAttachments;
  company: OrderFormCompany;
  partnerLinks: OrderFormPartnerLinks;
}

/**
 * 初期データ(既存受注の編集・見積からの作成・新規作成)を各状態へ流し込む。
 * 新規作成時は、既定の取引先を選んで明細の単価を取り直すところまで行う。
 */
export function useOrderFormInitialData({
  editingId,
  initialData,
  userMaster,
  currentUserEmployeeNumber,
  header,
  items,
  attachments,
  company,
  partnerLinks,
}: UseOrderFormInitialDataProps) {
  const {
    setOrderTitle,
    setPartnerId,
    setSourceQuoteId,
    setOrderDate,
    setStatus,
    setHasPendingUpdateRequest,
    setMemo,
    setTerms,
    setProjectId,
    setSalesPersonEmployeeNumber,
    setSalesPersonDepartment,
    setInputPersonEmployeeNumber,
    setDeliveryDate,
    setDeliveryPlace,
    setPaymentTerms,
    setIsPrepaid,
    setTransactionType,
    setPrepaidAt,
    resolveDepartmentId,
  } = header;
  const { setItems, setAutoDeliveryDate } = items;
  const { setAttachments, setSelectedFiles } = attachments;
  const {
    setCompanyName,
    setCompanyZip,
    setCompanyAddress,
    setCompanyTel,
    setCompanyFax,
  } = company;
  const { setDeliveryDestinationId } = partnerLinks;

  // 既存の伝票で会社の情報が無い時は、会社設定を読めた時点で1回だけ反映する(下の effect)
  const { settings: companySettings, error: companyError } = useCompanySettingsData();
  // 会社の情報の反映は1回だけ(読み直しで入力中の値を上書きしない)
  const companyFallbackPendingRef = useRef(false);
  // 直前に読めた会社設定(同じ画面で別の伝票を開いた時に、読み直さず使うため)
  const companySettingsRef = useRef(companySettings);

  useEffect(() => {
    companySettingsRef.current = companySettings;
  }, [companySettings]);

  useEffect(() => {
    // Item7: editingIdの有無に関わらず、initialDataがあれば常にそこから初期化する。
    // 見積からの受注作成(QuotePickerModal)はeditingId=nullのまま初期値だけ渡す
    // (この時点ではDBに未登録のため。既存受注の編集時はeditingId+initialDataの両方が揃う)
    if (initialData) {
      setOrderTitle(initialData.title || "");
      setPartnerId(initialData.partnerId || "");
      setSourceQuoteId(initialData.sourceQuoteId || null);
      setOrderDate(initialData.orderDate ? initialData.orderDate.split("T")[0] : "");
      setStatus(initialData.status || "DRAFT");
      // BUG-158: 承認待ちの変更申請があるか
      setHasPendingUpdateRequest(!!initialData.hasPendingUpdateRequest);
      setMemo(initialData.memo || "");
      setTerms(initialData.terms || "");
      setProjectId(initialData.projectId || "");

      const selectedEmployeeNumber = initialData.salesPersonEmployeeNumber || "";
      setSalesPersonEmployeeNumber(selectedEmployeeNumber);

      // Item7残課題: 既存受注の編集時は保存済みの値を復元する。見積からのプレフィル(editingId未確定)
      // では入力担当者は見積から引き継がず、ログインユーザーを既定値とする
      setInputPersonEmployeeNumber(
        editingId
          ? initialData.inputPersonEmployeeNumber || ""
          : currentUserEmployeeNumber || "",
      );

      const user = userMaster.find((u) => u.employeeNumber === selectedEmployeeNumber);

      const savedDept = initialData.companyDepartment || "";
      const resolvedId = resolveDepartmentId(savedDept, user);
      setSalesPersonDepartment(resolvedId);

      const dbCompName = initialData.companyName || "";
      const dbCompZip = initialData.companyZip || "";
      const dbCompAddr = initialData.companyAddress || "";
      const dbCompTel = initialData.companyTel || "";
      const dbCompFax = initialData.companyFax || "";

      setDeliveryDate(initialData.deliveryDate || "注文確定後、約2週間でお届け");
      // BUG-075: 保存済みのヘッダーの納期が日付なら、その日付のままの明細はヘッダーの変更に追随させる
      setAutoDeliveryDate(toItemDeliveryDate(initialData.deliveryDate || ""));
      setDeliveryPlace(initialData.deliveryPlace || "貴社指定場所");
      setDeliveryDestinationId(initialData.deliveryDestinationId || "");
      setPaymentTerms(initialData.paymentTerms || "貴社お支払基準に準拠");
      setIsPrepaid(initialData.isPrepaid || false);
      setTransactionType(initialData.transactionType === "ADVANCE" ? "ADVANCE" : "NORMAL");
      setPrepaidAt(initialData.prepaidAt ? initialData.prepaidAt.split("T")[0] : "");

      if (dbCompName.trim() === "" && dbCompAddr.trim() === "" && dbCompTel.trim() === "") {
        // 会社の情報が無い: 読めていれば今すぐ反映し、まだなら読めた時に反映する(保留)
        const cached = companySettingsRef.current;
        if (cached) {
          companyFallbackPendingRef.current = false;
          setCompanyName(cached.company_name || "");
          setCompanyZip(cached.company_zip || "");
          setCompanyAddress(cached.company_address || "");
          setCompanyTel(cached.company_tel || "");
          setCompanyFax(cached.company_fax || "");
        } else {
          companyFallbackPendingRef.current = true;
        }
      } else {
        companyFallbackPendingRef.current = false;
        setCompanyName(dbCompName);
        setCompanyZip(dbCompZip);
        setCompanyAddress(dbCompAddr);
        setCompanyTel(dbCompTel);
        setCompanyFax(dbCompFax);
      }

      // 保存時に inputType を持たない旧データの明細は、品目マスタにあるかを by-ids で確かめて種別を決める
      const legacyItemIds = (initialData.items ?? [])
        .filter((item: OrderItem) => !item.inputType && item.itemId)
        .map((item: OrderItem) => item.itemId);
      setItems(
        initialData.items && initialData.items.length > 0
          ? initialData.items.map((item: OrderItem) => ({
              ...item,
              inputType: item.inputType || "MASTER",
            }))
          : [
              {
                itemId: "",
                itemName: "",
                inputType: "MASTER",
                quantity: 1,
                unitPrice: 0,
                unitCode: "",
                taxCategoryCode: "",
              },
            ],
      );
      if (legacyItemIds.length > 0) {
        void requestMasterRowsByIds<{ id: string }>(PRODUCT_BY_IDS_PATH, [...new Set(legacyItemIds)])
          .then((rows) => {
            const masterIds = new Set(rows.map((row) => row.id));
            setItems((prev) =>
              prev.map((item) =>
                item.inputType === "MASTER" && legacyItemIds.includes(item.itemId) && !masterIds.has(item.itemId)
                  ? { ...item, inputType: "DIRECT" }
                  : item,
              ),
            );
          })
          .catch(() => undefined);
      }
      setAttachments(
        initialData.attachments && Array.isArray(initialData.attachments)
          ? initialData.attachments.map((att: OrderAttachment) => ({
              id: att.id,
              fileName: att.fileName,
              storageType: att.storageType,
              attachmentR2Path: att.attachmentR2Path || null,
              externalUrl: att.externalUrl || null,
              fileType: att.fileType || "OTHER",
            }))
          : [],
      );
      setSelectedFiles({});
    } else {
      setOrderTitle("");
      // 新規作成時の既定の取引先: 以前は取引先マスタの先頭(全件の一覧の先頭)を選んでいたが、全件は読まないため空にする
      setPartnerId("");
      setSourceQuoteId(null);
      setOrderDate(todayJst());
      setStatus("DRAFT");
      setHasPendingUpdateRequest(false);
      setMemo("");
      setTerms("");
      setProjectId("");
      // 2026-08-27: 新規作成時の既定値をログインユーザーに変更(以前はuserMaster[0]、
      // マスタの並び順で偶然先頭になったユーザーが毎回選ばれてしまっていた)
      const defaultEmployeeNumber =
        currentUserEmployeeNumber || userMaster[0]?.employeeNumber || "";
      setSalesPersonEmployeeNumber(defaultEmployeeNumber);
      const user = userMaster.find((u) => u.employeeNumber === defaultEmployeeNumber);
      const newFormDeptId = resolveDepartmentId("", user);
      setSalesPersonDepartment(newFormDeptId);
      setInputPersonEmployeeNumber(currentUserEmployeeNumber || "");

      setItems([
        {
          itemId: "",
          itemName: "",
          inputType: "MASTER",
          quantity: 1,
          unitPrice: 0,
          unitCode: "",
          taxCategoryCode: "",
        },
      ]);
      setAttachments([]);
      setSelectedFiles({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId, initialData, userMaster, currentUserEmployeeNumber]);

  useEffect(() => {
    if (companyError && companyFallbackPendingRef.current) console.error("会社設定の取得に失敗しました", companyError);
  }, [companyError]);

  useEffect(() => {
    if (!companyFallbackPendingRef.current || !companySettings) return;
    companyFallbackPendingRef.current = false;
    setCompanyName(companySettings.company_name || "");
    setCompanyZip(companySettings.company_zip || "");
    setCompanyAddress(companySettings.company_address || "");
    setCompanyTel(companySettings.company_tel || "");
    setCompanyFax(companySettings.company_fax || "");
  }, [companySettings, setCompanyName, setCompanyZip, setCompanyAddress, setCompanyTel, setCompanyFax]);
}
