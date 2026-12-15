import { useEffect, useRef } from "react";
import { useCompanySettingsData } from "../../../_shared/data/use-company-settings-data";
import { requestMasterRowsByIds } from "../../../_shared/hooks/master-row-batch";
import { PRODUCT_BY_IDS_PATH } from "../../../_shared/hooks/use-master-names";
import type { ProductListRow } from "../../../_shared/types/master-rows";
import type {
  PurchaseRecognitionRecord,
  UserOption,
  PurchaseRecognitionItem,
  PurchaseRecognitionAttachment,
  DepartmentMaster,
} from "../_types";
import { todayJst } from "shared/date/jst-date";
import { resolveDepartmentId } from "./usePurchaseRecognitionPartnerPerson";
import type { usePurchaseRecognitionFormState } from "./usePurchaseRecognitionFormState";

// 新規フォームの既定値、または編集対象の伝票の内容をフォームへ反映する(会社情報の取得を含む)
export function usePurchaseRecognitionInitialLoad({
  state,
  editingId,
  initialData,
  userMaster,
  departments,
  currentUserEmployeeNumber,
}: {
  state: ReturnType<typeof usePurchaseRecognitionFormState>;
  editingId: string | null;
  initialData?: PurchaseRecognitionRecord | null;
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
    setHasPendingUpdateRequest,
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

  // 会社情報は1回だけ反映する(読み直しで入力中の値を上書きしない)。
  // 新規は会社設定を読めた時点で反映し、編集で会社の情報が無い時は下の effect で反映する
  const { settings: companySettings, error: companyError } = useCompanySettingsData();
  const companyAppliedRef = useRef(false);
  const companyFallbackPendingRef = useRef(false);
  // 直前に読めた会社設定(同じ画面で別の伝票を開いた時に、読み直さず使うため)
  const companySettingsRef = useRef(companySettings);

  useEffect(() => {
    companySettingsRef.current = companySettings;
  }, [companySettings]);

  useEffect(() => {
    if (companyError && (!editingId || companyFallbackPendingRef.current)) {
      console.error("会社設定の取得に失敗しました", companyError);
    }
  }, [companyError, editingId]);

  useEffect(() => {
    if (editingId || companyAppliedRef.current || !companySettings) return;
    companyAppliedRef.current = true;
    setCompanyName(companySettings.company_name || "");
    setCompanyAddress(companySettings.company_address || "");
    setCompanyTel(companySettings.company_tel || "");
    setCompanyFax(companySettings.company_fax || "");
  }, [editingId, companySettings, setCompanyName, setCompanyAddress, setCompanyTel, setCompanyFax]);

  useEffect(() => {
    if (editingId && initialData) {
      setRecognitionTitle(initialData.title || "");
      setPartnerId(initialData.partnerId || "");
      setOrderId(initialData.orderId || "");
      setRecognitionDate(
        initialData.recognitionDate ? initialData.recognitionDate.split("T")[0] : "",
      );
      setStatus(initialData.status);
      // BUG-158: 承認待ちの変更申請があるか
      setHasPendingUpdateRequest(!!initialData.hasPendingUpdateRequest);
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
      setPaymentTerms(initialData.paymentTerms || "貴社お支払基準に準拠");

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

      setItems(
        initialData.items && initialData.items.length > 0
          ? initialData.items.map((item: PurchaseRecognitionItem) => ({
              ...item,
              // 入力形式が未設定の古い明細は、下で品目マスタに同じ ID があるかを by-ids で確かめて直す(PERF-13)
              inputType: item.inputType || "DIRECT",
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
      // 入力形式が未設定の古い明細: 品目マスタに同じ ID があればマスタ、無ければ手入力(従来の判定と同じ)。
      // 品目の全件は読まず、その明細の ID だけを by-ids で確かめる。並びが変わっていたら直さない
      const legacyItems = (initialData.items ?? [])
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !item.inputType && item.itemId);
      if (legacyItems.length > 0) {
        const ids = [...new Set(legacyItems.map(({ item }) => item.itemId))];
        void requestMasterRowsByIds<ProductListRow>(PRODUCT_BY_IDS_PATH, ids)
          .catch(() => [] as ProductListRow[])
          .then((rows) => {
            const masterIds = new Set(rows.map((row) => row.id));
            setItems((prev) =>
              prev.map((it, i) => {
                const hit = legacyItems.find((l) => l.index === i);
                if (!hit || it.itemId !== hit.item.itemId) return it;
                return { ...it, inputType: masterIds.has(hit.item.itemId) ? "MASTER" : "DIRECT" };
              }),
            );
          });
      }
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
      // 新規の仕入先は空で始める(従来は取引先の一覧の先頭を入れていた。全件を読まなくするため・要確認)
      setPartnerId("");
      setOrderId("");
      setRecognitionDate(todayJst());
      setStatus("DRAFT");
      setHasPendingUpdateRequest(false);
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
  }, [editingId, initialData, userMaster, currentUserEmployeeNumber]);

  useEffect(() => {
    if (!companyFallbackPendingRef.current || !companySettings) return;
    companyFallbackPendingRef.current = false;
    setCompanyName(companySettings.company_name || "");
    setCompanyAddress(companySettings.company_address || "");
    setCompanyTel(companySettings.company_tel || "");
    setCompanyFax(companySettings.company_fax || "");
  }, [companySettings, setCompanyName, setCompanyAddress, setCompanyTel, setCompanyFax]);
}
