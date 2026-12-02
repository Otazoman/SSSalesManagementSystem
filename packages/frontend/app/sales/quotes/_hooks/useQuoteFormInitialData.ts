import { useEffect } from "react";
import { apiFetchShared } from "../../../_shared/hooks/use-api-fetch";
import {
  QuoteRecord,
  PartnerMaster,
  ProductMaster,
  UserOption,
  QuoteItem,
  QuoteAttachment,
} from "../_types";
import { todayJst, addMonthsToDate } from "../../../_shared/jst-date";
import { CompanySettingsResponse, QuoteFormCompany } from "./useQuoteFormCompany";
import { QuoteFormHeader } from "./useQuoteFormHeader";
import { QuoteFormItems } from "./useQuoteFormItems";
import { QuoteFormAttachments } from "./useQuoteFormAttachments";
import { QuoteFormPartner } from "./useQuoteFormPartner";

interface UseQuoteFormInitialDataProps {
  editingId: string | null;
  initialData?: QuoteRecord | null;
  partners: PartnerMaster[];
  products: ProductMaster[];
  userMaster: UserOption[];
  currentUserEmployeeNumber?: string;
  header: QuoteFormHeader;
  items: QuoteFormItems;
  attachments: QuoteFormAttachments;
  company: QuoteFormCompany;
  partner: QuoteFormPartner;
}

/**
 * 初期データ(既存見積の編集・複写・新規作成)を各状態へ流し込む。
 * 新規作成時は、既定の得意先を選んで明細の単価を取り直すところまで行う。
 */
export function useQuoteFormInitialData({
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
  partner,
}: UseQuoteFormInitialDataProps) {
  const {
    setQuoteTitle,
    setCustomerId,
    setQuoteDate,
    setValidUntil,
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
    resolveDepartmentId,
  } = header;
  const { setItems } = items;
  const { setAttachments, setSelectedFiles } = attachments;
  const {
    setCompanyName,
    setCompanyZip,
    setCompanyAddress,
    setCompanyTel,
    setCompanyFax,
  } = company;
  const { handlePartnerChange } = partner;

  useEffect(() => {
    // 新規要望(2026-10-18): 過去の見積からの複写(useQuoteListActions.handleCopyToNewForm)は
    // editingId=nullのままinitialDataだけを渡す(受注のQuotePickerModalと同じ方式、保存するまでDBには書き込まない)。
    // その場合は見積日・有効期限・ステータス・入力担当者を新規作成時と同じ既定値にする
    if (initialData) {
      const isCopy = !editingId;
      setQuoteTitle(initialData.title || "");
      setCustomerId(initialData.customerId);
      setCustomerId(initialData.customerId || initialData.partnerId || "");
      setQuoteDate(
        isCopy
          ? todayJst()
          : initialData.quoteDate
            ? initialData.quoteDate.split("T")[0]
            : "",
      );
      setValidUntil(
        isCopy
          ? addMonthsToDate(todayJst(), 1)
          : initialData.validUntil
            ? initialData.validUntil.split("T")[0]
            : "",
      );
      setStatus(isCopy ? "DRAFT" : initialData.status);
      setMemo(initialData.memo || "");
      setTerms(initialData.terms || "");
      setProjectId(initialData.projectId || "");

      const selectedEmployeeNumber = initialData.salesPersonEmployeeNumber || "";
      setSalesPersonEmployeeNumber(selectedEmployeeNumber);

      // Item7残課題(見積へも展開): 既存見積の編集時は保存済みの値を復元する。
      // 複写時は複写元から引き継がず、新規作成時と同じくログインユーザーを既定値とする
      setInputPersonEmployeeNumber(
        isCopy ? currentUserEmployeeNumber || "" : initialData.inputPersonEmployeeNumber || "",
      );

      const user = userMaster.find(
        (u) => u.employeeNumber === selectedEmployeeNumber,
      );

      // 見積に既存保存された部署名があればそれを、無ければユーザーマスタの所属部署を参照
      const savedDept =
        initialData.companyDepartment || initialData.company_department || "";

      const resolvedId = resolveDepartmentId(savedDept, user);
      setSalesPersonDepartment(resolvedId);

      const dbCompName =
        initialData.company_name || initialData.companyName || "";
      const dbCompZip = initialData.company_zip || initialData.companyZip || "";
      const dbCompAddr =
        initialData.company_address || initialData.companyAddress || "";
      const dbCompTel = initialData.company_tel || initialData.companyTel || "";
      const dbCompFax = initialData.company_fax || initialData.companyFax || "";

      setDeliveryDate(
        initialData.delivery_date ||
          initialData.deliveryDate ||
          "注文確定後、約2週間でお届け",
      );
      setDeliveryPlace(
        initialData.delivery_place ||
          initialData.deliveryPlace ||
          "貴社指定場所",
      );
      setPaymentTerms(
        initialData.payment_terms ||
          initialData.paymentTerms ||
          "貴社お支払基準に準拠",
      );

      if (
        dbCompName.trim() === "" &&
        dbCompAddr.trim() === "" &&
        dbCompTel.trim() === ""
      ) {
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
          ? initialData.items.map((item: QuoteItem) => {
              const isMasterProduct = products.some(
                (p) => p.id === item.itemId,
              );
              return {
                ...item,
                inputType:
                  item.inputType || (isMasterProduct ? "MASTER" : "DIRECT"),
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
          ? initialData.attachments.map((att: QuoteAttachment) => ({
              id: att.id, // IDを確実に引き継ぐ
              fileName: att.fileName,
              storageType: att.storageType,
              attachmentR2Path: att.attachmentR2Path || null, // R2パスを確実に保持する
              externalUrl: att.externalUrl || null,
              fileType: att.fileType || "OTHER",
            }))
          : [],
      );
      setSelectedFiles({});
    } else {
      setQuoteTitle("");
      const defaultPartnerId = partners[0]?.id || "";
      setCustomerId(defaultPartnerId);
      setQuoteDate(todayJst());
      setValidUntil(addMonthsToDate(todayJst(), 1));
      setStatus("DRAFT");
      setMemo("");
      setTerms("");
      setProjectId("");
      // 2026-08-27: 新規作成時の既定値をログインユーザーに変更(以前はuserMaster[0]、
      // マスタの並び順で偶然先頭になったユーザーが毎回選ばれてしまっていた)
      const defaultEmployeeNumber =
        currentUserEmployeeNumber || userMaster[0]?.employeeNumber || "";
      setSalesPersonEmployeeNumber(defaultEmployeeNumber);
      const user = userMaster.find(
        (u) => u.employeeNumber === defaultEmployeeNumber,
      );
      // 💡 user.departments[0] も探索するように修正
      // 新規作成時
      const newFormDeptId = resolveDepartmentId("", user);
      setSalesPersonDepartment(newFormDeptId);
      setInputPersonEmployeeNumber(currentUserEmployeeNumber || "");

      const defaultItems: QuoteItem[] = [
        {
          itemId: "",
          itemName: "",
          inputType: "MASTER",
          quantity: 1,
          unitPrice: 0,
          unitCode: "",
          taxCategoryCode: "",
        },
      ];
      setItems(defaultItems);
      setAttachments([]);
      setSelectedFiles({});
      if (defaultPartnerId) {
        // 💡 ここでitems state(クロージャ捕捉時点では旧レンダーの値)ではなく、
        // 直前にsetItems()した defaultItems を明示的に渡す。渡さないと
        // handleCustomerChange内のsetItems(updatedItems)が古いitemsを元に
        // 計算した結果で上書きし、今設定したばかりのデフォルト明細行が消えてしまう。
        handlePartnerChange(defaultPartnerId, defaultItems);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId, initialData, partners, userMaster, products, currentUserEmployeeNumber]);
}
