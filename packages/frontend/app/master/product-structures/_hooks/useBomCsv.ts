import React from "react";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { useCsvImport } from "../../../_shared/hooks/use-csv-import";
import type { BomPageState } from "./useBomPageState";

interface UseBomCsvProps {
  canCsvAction: boolean;
  isItemStructureWfEnabled: boolean;
  page: BomPageState;
  loadLookups: () => Promise<void>;
  syncStructures: () => Promise<void>;
}

// 品目構成のCSVダウンロードと取込
export function useBomCsv({
  canCsvAction,
  isItemStructureWfEnabled,
  page,
  loadLookups,
  syncStructures,
}: UseBomCsvProps) {
  const {
    isSubmitting,
    setIsSubmitting,
    setError,
    setMessage,
    searchParentId,
    searchChildId,
    filterPeriod,
  } = page;

  const { download: downloadCsv } = useCsvDownload({
    fileNamePrefix: "products_bom_master",
    onError: () => setError("CSVダウンロードに失敗しました"),
  });
  const handleDownloadCsv = async () => {
    if (!canCsvAction || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const params = new URLSearchParams({
        parentItemId: searchParentId,
        childItemId: searchChildId,
        periodStatus: filterPeriod,
      });
      await downloadCsv(`/api/item-structures/csv-download?${params.toString()}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const { importCsv } = useCsvImport({
    onSuccess: () => {
      void loadLookups();
      void syncStructures();
    },
    onMessage: setMessage,
    onError: setError,
  });
  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (
      !e.target.files?.[0] ||
      !canCsvAction ||
      isSubmitting ||
      isItemStructureWfEnabled
    )
      return;
    setError("");
    setMessage("");
    setIsSubmitting(true);
    try {
      await importCsv("/api/item-structures/bulk-register", e);
    } finally {
      setIsSubmitting(false);
    }
  };

  return { handleDownloadCsv, handleImportCsv };
}
