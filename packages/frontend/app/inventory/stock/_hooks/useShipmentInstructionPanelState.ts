"use client";

import { useState } from "react";
import { usePagePermissions } from "../../../_shared/app/use-page-permission";
import { usePaginationSetting } from "../../../_shared/hooks/use-pagination-setting";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { sendIdsInChunks, type BulkSendResult } from "../../../_shared/bulk-send-chunks";
import {
  useShipmentInstructionForm,
  ShipmentInstructionEditTarget,
} from "./useShipmentInstructionForm";
import { useShipmentInstructionHistory } from "./useShipmentInstructionHistory";
import {
  ShipmentInstructionHeaderRecord,
  ShipmentInstructionItemRecord,
} from "../_types";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { issueReportPdf, issueReportPdfs } from "../../../_shared/report-pdf/issue-report-pdf";
import type { ShipmentInstructionPanelProps } from "../_components/ShipmentInstructionPanel";

export function useShipmentInstructionPanelState({
  initialEditTarget,
  onEditConsumed,
  fromSalesOrderId,
  createPrefill,
}: ShipmentInstructionPanelProps) {
  const confirm = useConfirm();
  // TSK-020: 新規の発行は登録の権限、修正して再申請・取消・PDF の発行・メール送信は更新の権限で確かめる(サーバーと同じ)
  const { isShippingInstructionWfEnabled, departments, canCreate, canUpdate } = usePagePermissions();
  const { paginationEnabled } = usePaginationSetting();
  const [message, setMessageState] = useState<{
    message?: string;
    error?: string;
  }>({});
  const [editTarget, setEditTarget] =
    useState<ShipmentInstructionEditTarget | null>(initialEditTarget || null);
  const canSubmitForm = editTarget ? canUpdate : canCreate;

  const history = useShipmentInstructionHistory(paginationEnabled, true);
  const form = useShipmentInstructionForm(
    (msg) => {
      setMessageState({ message: msg });
      setEditTarget(null);
      onEditConsumed?.();
      void history.refetch();
    },
    editTarget,
    createPrefill,
    fromSalesOrderId,
    departments,
  );

  const { download: downloadCsv } = useCsvDownload({
    fileNamePrefix: "shipment_instructions_export",
    onError: (msg) => setMessageState({ error: msg }),
  });
  const { download: downloadInstructionCsv } = useCsvDownload({
    fileNamePrefix: "shipment_instruction",
    onError: (msg) => setMessageState({ error: msg }),
  });

  const [generatingPdfId, setGeneratingPdfId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkSending, setBulkSending] = useState(false);

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkSend = async () => {
    if (selectedIds.size === 0) return;
    setMessageState({});
    setBulkSending(true);
    try {
      const result = await issueReportPdfs("/api/shipment-instructions", Array.from(selectedIds), { defaultErrorMessage: "一括PDF発行・送信に失敗しました" });
      // BUG-113: REQ-012 で PDF の発行ではメールを送らなくなったため、発行できた指示書を倉庫の登録済みの担当者へ送る
      const issuedIds = result.results.filter((r) => r.success).map((r) => r.id);
      const issued = `${result.results.length}件中${issuedIds.length}件のPDFを発行しました。`;
      if (issuedIds.length === 0) {
        setMessageState({ error: `${issued}${result.results.map((r) => r.message).filter(Boolean).join(" / ")}` });
      } else {
        // TSK-016: サーバーへは数件ずつに分けて送る(1回の送信で D1 を使える回数の上限を超えないように)
        const mail = await sendIdsInChunks(
          issuedIds,
          (ids) =>
            apiFetch<BulkSendResult>("/api/shipment-instructions/bulk-send-email", {
              method: "POST",
              json: { ids },
              defaultErrorMessage: "メールの一括送信に失敗しました",
            }),
          (results) => {
            const failed = results.filter((r) => r.status === "FAILED").length;
            return `${results.length - failed} 件の出荷指示書のメール送信を予約しました${failed > 0 ? `(失敗: ${failed}件)` : ""}`;
          },
        );
        const failures = (mail.results ?? []).filter((r) => r.status === "FAILED").map((r) => `${r.id}: ${r.error}`);
        setMessageState(
          failures.length > 0
            ? { message: `${issued}${mail.message ?? ""}`, error: failures.join(" / ") }
            : { message: `${issued}${mail.message ?? ""}` },
        );
      }
      setSelectedIds(new Set());
      void history.refetch();
    } catch (err: unknown) {
      setMessageState({
        error:
          err instanceof Error
            ? err.message
            : "一括PDF発行・送信に失敗しました",
      });
    } finally {
      setBulkSending(false);
    }
  };

  const handleGeneratePdf = async (id: string) => {
    setMessageState({});
    setGeneratingPdfId(id);
    try {
      const result = await issueReportPdf<{ message: string }>("/api/shipment-instructions", id, { defaultErrorMessage: "出荷指示書PDFの生成に失敗しました" });
      setMessageState({ message: result.message });
      void history.refetch();
    } catch (err: unknown) {
      setMessageState({
        error:
          err instanceof Error
            ? err.message
            : "出荷指示書PDFの生成に失敗しました",
      });
    } finally {
      setGeneratingPdfId(null);
    }
  };

  // 消込状況(品目×ロット単位の指示数量/消込済み数量/残数量)の行展開表示
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [expandedItems, setExpandedItems] = useState<
    ShipmentInstructionItemRecord[]
  >([]);
  const [expandLoading, setExpandLoading] = useState(false);

  const toggleExpand = async (id: string) => {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(id);
    setExpandLoading(true);
    try {
      const detail = await apiFetch<{ items: ShipmentInstructionItemRecord[] }>(
        `/api/shipment-instructions/${id}`,
      );
      setExpandedItems(detail.items);
    } catch (err: unknown) {
      setMessageState({
        error:
          err instanceof Error ? err.message : "消込状況の取得に失敗しました",
      });
      setExpandedId(null);
    } finally {
      setExpandLoading(false);
    }
  };

  const [cancelingId, setCancelingId] = useState<string | null>(null);

  const handleCancel = async (id: string) => {
    if (!(await confirm(`出荷指示[${id}]を取消しますか？(取消後は元に戻せません)`)))
      return;
    setMessageState({});
    setCancelingId(id);
    try {
      const result = await apiFetch<{ message: string }>(
        `/api/shipment-instructions/${id}/cancel`,
        {
          method: "POST",
          defaultErrorMessage: "出荷指示の取消に失敗しました",
        },
      );
      setMessageState({ message: result.message });
      void history.refetch();
    } catch (err: unknown) {
      setMessageState({
        error:
          err instanceof Error ? err.message : "出荷指示の取消に失敗しました",
      });
    } finally {
      setCancelingId(null);
    }
  };

  const handleEdit = async (id: string) => {
    setMessageState({});
    try {
      const detail = await apiFetch<{
        header: ShipmentInstructionHeaderRecord;
        items: ShipmentInstructionItemRecord[];
      }>(`/api/shipment-instructions/${id}`);
      setEditTarget({
        headerId: id,
        partnerId: detail.header.partnerId,
        warehouseId: detail.header.warehouseId,
        instructedShipDate: detail.header.instructedShipDate,
        memo: detail.header.memo,
        items: detail.items,
      });
    } catch (err: unknown) {
      setMessageState({
        error: err instanceof Error ? err.message : "詳細の取得に失敗しました",
      });
    }
  };

  return {
    message,
    setMessageState,
    editTarget,
    setEditTarget,
    canSubmitForm,
    isShippingInstructionWfEnabled,
    departments,
    canUpdate,
    paginationEnabled,
    history,
    form,
    downloadCsv,
    downloadInstructionCsv,
    generatingPdfId,
    selectedIds,
    setSelectedIds,
    toggleSelected,
    bulkSending,
    handleBulkSend,
    handleGeneratePdf,
    expandedId,
    expandedItems,
    expandLoading,
    toggleExpand,
    cancelingId,
    handleCancel,
    handleEdit,
  };
}

export type ShipmentInstructionPanelState = ReturnType<typeof useShipmentInstructionPanelState>;
