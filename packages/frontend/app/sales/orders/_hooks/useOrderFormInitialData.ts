import { useEffect } from "react";
import { apiFetchShared } from "../../../_shared/hooks/use-api-fetch";
import {
  OrderRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  OrderItem,
  OrderAttachment,
} from "../_types";
import { todayJst } from "../../../_shared/jst-date";
import { CompanySettingsResponse, OrderFormCompany } from "./useOrderFormCompany";
import { OrderFormHeader } from "./useOrderFormHeader";
import { OrderFormItems, toItemDeliveryDate } from "./useOrderFormItems";
import { OrderFormAttachments } from "./useOrderFormAttachments";
import { OrderFormPartnerChange } from "./useOrderFormPartnerChange";
import { OrderFormPartnerLinks } from "./useOrderFormPartnerLinks";

interface UseOrderFormInitialDataProps {
  editingId: string | null;
  initialData?: Partial<OrderRecord> | null;
  partners: PartnerMaster[];
  products: ProductMaster[];
  userMaster: UserOption[];
  currentUserEmployeeNumber?: string;
  header: OrderFormHeader;
  items: OrderFormItems;
  attachments: OrderFormAttachments;
  company: OrderFormCompany;
  partnerLinks: OrderFormPartnerLinks;
  partnerChange: OrderFormPartnerChange;
}

/**
 * 初期データ(既存受注の編集・見積からの作成・新規作成)を各状態へ流し込む。
 * 新規作成時は、既定の取引先を選んで明細の単価を取り直すところまで行う。
 */
export function useOrderFormInitialData({
  editingId,
  initialData,
  partners,
  products,
  userMaster,
  currentUserEmployeeNumber,
  header,
  items,
  attachments,
  company,
  partnerLinks,
  partnerChange,
}: UseOrderFormInitialDataProps) {
  const {
    setOrderTitle,
    setPartnerId,
    setSourceQuoteId,
    setOrderDate,
    setStatus,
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
  const { handlePartnerChange } = partnerChange;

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
        apiFetchShared<CompanySettingsResponse>("/api/company-settings")
          .then((compData) => {
            setCompanyName(compData.company_name || "");
            setCompanyZip(compData.company_zip || "");
            setCompanyAddress(compData.company_address || "");
            setCompanyTel(compData.company_tel || "");
            setCompanyFax(compData.company_fax || "");
          })
          .catch((err) => {
            console.error("会社設定の取得に失敗しました", err);
          });
      } else {
        setCompanyName(dbCompName);
        setCompanyZip(dbCompZip);
        setCompanyAddress(dbCompAddr);
        setCompanyTel(dbCompTel);
        setCompanyFax(dbCompFax);
      }

      setItems(
        initialData.items && initialData.items.length > 0
          ? initialData.items.map((item: OrderItem) => {
              const isMasterProduct = products.some((p) => p.id === item.itemId);
              return {
                ...item,
                inputType: item.inputType || (isMasterProduct ? "MASTER" : "DIRECT"),
              };
            })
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
      const defaultPartnerId = partners[0]?.id || "";
      setPartnerId(defaultPartnerId);
      setSourceQuoteId(null);
      setOrderDate(todayJst());
      setStatus("DRAFT");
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
      if (defaultPartnerId) {
        handlePartnerChange(defaultPartnerId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId, initialData, partners, userMaster, products, currentUserEmployeeNumber]);
}
