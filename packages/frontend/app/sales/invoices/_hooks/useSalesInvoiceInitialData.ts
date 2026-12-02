import { useEffect } from "react";
import { apiFetchShared } from "../../../_shared/hooks/use-api-fetch";
import {
  SalesInvoiceRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  SalesInvoiceItem,
  SalesInvoiceAttachment,
} from "../_types";
import { todayJst } from "../../../_shared/jst-date";
import { CompanySettingsResponse, SalesInvoiceCompany } from "./useSalesInvoiceCompany";
import { SalesInvoiceFormHeader } from "./useSalesInvoiceFormHeader";
import { SalesInvoiceFormItems } from "./useSalesInvoiceItems";
import { SalesInvoiceFormAttachments } from "./useSalesInvoiceAttachments";

interface UseSalesInvoiceInitialDataProps {
  editingId: string | null;
  initialData?: SalesInvoiceRecord | null;
  partners: PartnerMaster[];
  products: ProductMaster[];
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
  partners,
  products,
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

  useEffect(() => {
    if (editingId && initialData) {
      setInvoiceTitle(initialData.title || "");
      setPartnerId(initialData.partnerId || "");
      setSalesOrderId(initialData.salesOrderId || "");
      setInvoiceDate(initialData.invoiceDate ? initialData.invoiceDate.split("T")[0] : "");
      setStatus(initialData.status);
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
        apiFetchShared<CompanySettingsResponse>("/api/company-settings")
          .then((compData) => {
            setCompanyName(compData.company_name || "");
            setCompanyAddress(compData.company_address || "");
            setCompanyTel(compData.company_tel || "");
            setCompanyFax(compData.company_fax || "");
          })
          .catch((err) => console.error("会社設定の取得に失敗しました", err));
      } else {
        setCompanyName(dbCompName);
        setCompanyAddress(dbCompAddr);
        setCompanyTel(dbCompTel);
        setCompanyFax(dbCompFax);
      }

      setItems(
        initialData.items && initialData.items.length > 0
          ? initialData.items.map((item: SalesInvoiceItem) => {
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
                sourceOrderItemId: null,
              },
            ],
      );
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
      const defaultPartnerId = partners[0]?.id || "";
      setPartnerId(defaultPartnerId);
      setSalesOrderId("");
      setInvoiceDate(todayJst());
      setStatus("DRAFT");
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
  }, [editingId, initialData, partners, userMaster, products, currentUserEmployeeNumber]);
}
