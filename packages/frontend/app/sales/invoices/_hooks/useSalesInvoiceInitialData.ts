import { useEffect, useRef } from "react";
import { useCompanySettingsData } from "../../../_shared/data/use-company-settings-data";
import {
  SalesInvoiceRecord,
  UserOption,
  SalesInvoiceItem,
  SalesInvoiceAttachment,
} from "../_types";
import { todayJst } from "shared/date/jst-date";
import { settleMasterInputTypes } from "../../_lib/master-lookups";
import { SalesInvoiceCompany } from "./useSalesInvoiceCompany";
import { SalesInvoiceFormHeader } from "./useSalesInvoiceFormHeader";
import { SalesInvoiceFormItems } from "./useSalesInvoiceItems";
import { SalesInvoiceFormAttachments } from "./useSalesInvoiceAttachments";

interface UseSalesInvoiceInitialDataProps {
  editingId: string | null;
  initialData?: SalesInvoiceRecord | null;
  userMaster: UserOption[];
  currentUserEmployeeNumber?: string;
  header: SalesInvoiceFormHeader;
  items: SalesInvoiceFormItems;
  attachments: SalesInvoiceFormAttachments;
  company: SalesInvoiceCompany;
}

/**
 * 初期データ(既存売上の編集・新規作成)を各状態へ流し込む。
 * 赤伝のプレフィルと元売上の候補は useSalesInvoiceCorrection で行う。
 */
export function useSalesInvoiceInitialData({
  editingId,
  initialData,
  userMaster,
  currentUserEmployeeNumber,
  header,
  items,
  attachments,
  company,
}: UseSalesInvoiceInitialDataProps) {
  const {
    setInvoiceTitle,
    setPartnerId,
    setSalesOrderId,
    setInvoiceDate,
    setStatus,
    setHasPendingUpdateRequest,
    setDocumentType,
    setOriginalInvoiceId,
    setMemo,
    setProjectId,
    setSalesPersonEmployeeNumber,
    setSalesPersonDepartment,
    setInputPersonEmployeeNumber,
    setPaymentTerms,
    resolveDepartmentId,
  } = header;
  const { setItems } = items;
  const { setAttachments, setSelectedFiles } = attachments;
  const { setCompanyName, setCompanyAddress, setCompanyTel, setCompanyFax } = company;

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
    if (editingId && initialData) {
      setInvoiceTitle(initialData.title || "");
      setPartnerId(initialData.partnerId || "");
      setSalesOrderId(initialData.salesOrderId || "");
      setInvoiceDate(initialData.invoiceDate ? initialData.invoiceDate.split("T")[0] : "");
      setStatus(initialData.status);
      // BUG-158: 承認待ちの変更申請があるか
      setHasPendingUpdateRequest(!!initialData.hasPendingUpdateRequest);
      setDocumentType(initialData.documentType || "SALE");
      setOriginalInvoiceId(initialData.originalInvoiceId || "");
      setMemo(initialData.memo || "");
      setProjectId(initialData.projectId || "");

      const selectedEmployeeNumber = initialData.salesPersonEmployeeNumber || "";
      setSalesPersonEmployeeNumber(selectedEmployeeNumber);
      setInputPersonEmployeeNumber(initialData.inputPersonEmployeeNumber || "");

      const user = userMaster.find((u) => u.employeeNumber === selectedEmployeeNumber);
      const savedDept = initialData.companyDepartment || initialData.company_department || "";
      setSalesPersonDepartment(resolveDepartmentId(savedDept, user));

      const dbCompName = initialData.company_name || initialData.companyName || "";
      const dbCompAddr = initialData.company_address || initialData.companyAddress || "";
      const dbCompTel = initialData.company_tel || initialData.companyTel || "";
      const dbCompFax = initialData.company_fax || initialData.companyFax || "";
      setPaymentTerms(initialData.payment_terms || initialData.paymentTerms || "貴社お支払基準に準拠");

      if (dbCompName.trim() === "" && dbCompAddr.trim() === "" && dbCompTel.trim() === "") {
        // 会社の情報が無い: 読めていれば今すぐ反映し、まだなら読めた時に反映する(保留)
        const cached = companySettingsRef.current;
        if (cached) {
          companyFallbackPendingRef.current = false;
          setCompanyName(cached.company_name || "");
          setCompanyAddress(cached.company_address || "");
          setCompanyTel(cached.company_tel || "");
          setCompanyFax(cached.company_fax || "");
        } else {
          companyFallbackPendingRef.current = true;
        }
      } else {
        companyFallbackPendingRef.current = false;
        setCompanyName(dbCompName);
        setCompanyAddress(dbCompAddr);
        setCompanyTel(dbCompTel);
        setCompanyFax(dbCompFax);
      }

      // 保存時に inputType を持たない旧データの明細は、品目マスタにあるかを by-ids で確かめて種別を決める
      const legacyItemIds = (initialData.items ?? [])
        .filter((item: SalesInvoiceItem) => !item.inputType)
        .map((item: SalesInvoiceItem) => item.itemId);
      setItems(
        initialData.items && initialData.items.length > 0
          ? initialData.items.map((item: SalesInvoiceItem) => ({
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
                sourceOrderItemId: null,
              },
            ],
      );
      settleMasterInputTypes(setItems, legacyItemIds);
      setAttachments(
        initialData.attachments && Array.isArray(initialData.attachments)
          ? initialData.attachments.map((att: SalesInvoiceAttachment) => ({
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
      setInvoiceTitle("");
      // 新規作成時の既定の得意先: 以前は取引先マスタの先頭を選んでいたが、全件は読まないため空にする
      setPartnerId("");
      setSalesOrderId("");
      setInvoiceDate(todayJst());
      setStatus("DRAFT");
      setHasPendingUpdateRequest(false);
      setDocumentType("SALE");
      setOriginalInvoiceId("");
      setMemo("");
      setProjectId("");
      setPaymentTerms("貴社お支払基準に準拠");

      const defaultEmployeeNumber = currentUserEmployeeNumber || userMaster[0]?.employeeNumber || "";
      setSalesPersonEmployeeNumber(defaultEmployeeNumber);
      const user = userMaster.find((u) => u.employeeNumber === defaultEmployeeNumber);
      setSalesPersonDepartment(resolveDepartmentId("", user));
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
          sourceOrderItemId: null,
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
    setCompanyAddress(companySettings.company_address || "");
    setCompanyTel(companySettings.company_tel || "");
    setCompanyFax(companySettings.company_fax || "");
  }, [companySettings, setCompanyName, setCompanyAddress, setCompanyTel, setCompanyFax]);
}
