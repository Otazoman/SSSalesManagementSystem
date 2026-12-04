import { useState, useCallback, type ChangeEvent } from "react";

// 購買の伝票(発注・購買申請)の添付ファイル欄。行の追加・削除・名前/外部リンクの変更と、
// 保存時に送るファイル(selectedFiles)を管理する。R2 の添付と共有リンク(外部URL)の両方を扱う。
// 行は差し替え(新しい配列を作る)で更新する。

export type DocumentAttachmentStorageType = "R2" | "GOOGLE_DRIVE";

interface DocumentAttachmentRowShape {
  fileName: string;
  storageType: DocumentAttachmentStorageType;
  externalUrl?: string | null;
}

export function useDocumentAttachmentRows<T extends DocumentAttachmentRowShape>() {
  const [attachments, setAttachments] = useState<T[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<Record<string, File>>({});

  const handleAddAttachmentRow = useCallback((storageType: DocumentAttachmentStorageType) => {
    setAttachments((prev) => [...prev, { fileName: "", storageType, externalUrl: "" } as T]);
  }, []);

  const handleRemoveAttachmentRow = useCallback((index: number, fileName: string) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
    setSelectedFiles((prev) => {
      const next = { ...prev };
      delete next[fileName];
      return next;
    });
  }, []);

  const handleFileSelection = useCallback((index: number, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachments((prev) => prev.map((att, i) => (i === index ? { ...att, fileName: file.name } : att)));
    setSelectedFiles((prev) => ({ ...prev, [file.name]: file }));
  }, []);

  const handleAttachmentFileNameChange = useCallback((index: number, value: string) => {
    setAttachments((prev) => prev.map((att, i) => (i === index ? { ...att, fileName: value } : att)));
  }, []);

  const handleAttachmentExternalUrlChange = useCallback((index: number, value: string) => {
    setAttachments((prev) => prev.map((att, i) => (i === index ? { ...att, externalUrl: value } : att)));
  }, []);

  return {
    attachments,
    setAttachments,
    selectedFiles,
    setSelectedFiles,
    handleAddAttachmentRow,
    handleRemoveAttachmentRow,
    handleFileSelection,
    handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange,
  };
}
