import { useEffect } from "react";
import { apiFetchShared } from "../../../_shared/hooks/use-api-fetch";
import type {
  PurchaseRecognitionRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  PurchaseRecognitionItem,
  PurchaseRecognitionAttachment,
  DepartmentMaster,
} from "../_types";
import { todayJst } from "../../../_shared/jst-date";
import { resolveDepartmentId } from "./usePurchaseRecognitionPartnerPerson";
import type { usePurchaseRecognitionFormState } from "./usePurchaseRecognitionFormState";

interface CompanySettingsResponse {
  company_name?: string;
  company_address?: string;
  company_tel?: string;
  company_fax?: string;
}

// 新規フォームの既定値、または編集対象の伝票の内容をフォームへ反映する(会社情報の取得を含む)
export function usePurchaseRecognitionInitialLoad({
  state,
  editingId,
  initialData,
  partners,
  products,
  userMaster,
  departments,
  currentUserEmployeeNumber,
}: {
  state: ReturnType<typeof usePurchaseRecognitionFormState>;
  editingId: string | null;
  initialData?: PurchaseRecognitionRecord | null;
  partners: PartnerMaster[];
  products: ProductMaster[];
  userMaster: UserOption[];
  departments: DepartmentMaster[];
  currentUserEmployeeNumber?: string;
}) {
  const {
    setRecognitionTitle,
    setPartnerId,
    setOrderId,
    setRecognitionDate,
    setStatus,
    setDocumentType,
    setOriginalRecognitionId,
    setPurchasePersonEmployeeNumber,
    setPurchasePersonDepartment,
    setInputPersonEmployeeNumber,
    setMemo,
    setProjectId,
    setReceiptIds,
    setCompanyName,
    setCompanyAddress,
    setCompanyTel,
    setCompanyFax,
    setPaymentTerms,
    setItems,
    setAttachments,
    setSelectedFiles,
  } = state;

  useEffect(() => {
    async function loadCompanySettings() {
      try {
        const data = await apiFetchShared<CompanySettingsResponse>("/api/company-settings");
        setCompanyName(data.company_name || "");
        setCompanyAddress(data.company_address || "");
        setCompanyTel(data.company_tel || "");
        setCompanyFax(data.company_fax || "");
      } catch (err) {
        console.error("会社設定の取得に失敗しました", err);
      }
    }
    if (!editingId) {
      void loadCompanySettings();
    }
  }, [editingId, setCompanyName, setCompanyAddress, setCompanyTel, setCompanyFax]);

  useEffect(() => {
    if (editingId && initialData) {
      setRecognitionTitle(initialData.title || "");
      setPartnerId(initialData.partnerId || "");
      setOrderId(initialData.orderId || "");
      setRecognitionDate(
        initialData.recognitionDate ? initialData.recognitionDate.split("T")[0] : "",
      );
      setStatus(initialData.status);
      setDocumentType(initialData.documentType || "PURCHASE");
      setOriginalRecognitionId(initialData.originalRecognitionId || "");
      setMemo(initialData.memo || "");
      setProjectId(initialData.projectId || "");
      setReceiptIds(Array.isArray(initialData.receiptIds) ? initialData.receiptIds : []);

      const selectedEmployeeNumber = initialData.purchasePersonEmployeeNumber || "";
      setPurchasePersonEmployeeNumber(selectedEmployeeNumber);
      setInputPersonEmployeeNumber(initialData.inputPersonEmployeeNumber || "");

      const user = userMaster.find((u) => u.employeeNumber === selectedEmployeeNumber);
      const savedDept = initialData.companyDepartment || initialData.company_department || "";
      setPurchasePersonDepartment(resolveDepartmentId(departments, savedDept, user));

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
          ? initialData.items.map((item: PurchaseRecognitionItem) => {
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
          ? initialData.attachments.map((att: PurchaseRecognitionAttachment) => ({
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
      setRecognitionTitle("");
      const defaultPartnerId = partners[0]?.id || "";
      setPartnerId(defaultPartnerId);
      setOrderId("");
      setRecognitionDate(todayJst());
      setStatus("DRAFT");
      setDocumentType("PURCHASE");
      setOriginalRecognitionId("");
      setMemo("");
      setProjectId("");
      setPaymentTerms("貴社お支払基準に準拠");

      const defaultEmployeeNumber = currentUserEmployeeNumber || userMaster[0]?.employeeNumber || "";
      setPurchasePersonEmployeeNumber(defaultEmployeeNumber);
      const user = userMaster.find((u) => u.employeeNumber === defaultEmployeeNumber);
      setPurchasePersonDepartment(resolveDepartmentId(departments, "", user));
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
