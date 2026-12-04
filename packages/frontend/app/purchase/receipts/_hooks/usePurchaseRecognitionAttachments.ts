import type { usePurchaseRecognitionFormState } from "./usePurchaseRecognitionFormState";

// 添付ファイルの行(R2のファイル・共有リンク)と、選んだファイルの保持
export function usePurchaseRecognitionAttachments({
  state,
}: {
  state: ReturnType<typeof usePurchaseRecognitionFormState>;
}) {
  const { attachments, setAttachments, selectedFiles, setSelectedFiles } = state;

  const handleAddAttachmentRow = (storageType: "R2" | "GOOGLE_DRIVE") => {
    setAttachments([...attachments, { fileName: "", storageType, externalUrl: "" }]);
  };

  const handleRemoveAttachmentRow = (index: number, fileName: string) => {
    const updatedAtts = [...attachments];
    updatedAtts.splice(index, 1);
    setAttachments(updatedAtts);

    const updatedFiles = { ...selectedFiles };
    delete updatedFiles[fileName];
    setSelectedFiles(updatedFiles);
  };

  const handleFileSelection = (index: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const updatedAtts = [...attachments];
    updatedAtts[index].fileName = file.name;
    setAttachments(updatedAtts);

    setSelectedFiles({ ...selectedFiles, [file.name]: file });
  };

  const handleAttachmentFileNameChange = (index: number, value: string) => {
    const updated = [...attachments];
    updated[index].fileName = value;
    setAttachments(updated);
  };

  const handleAttachmentExternalUrlChange = (index: number, value: string) => {
    const updated = [...attachments];
    updated[index].externalUrl = value;
    setAttachments(updated);
  };

  return {
    handleAddAttachmentRow,
    handleRemoveAttachmentRow,
    handleFileSelection,
    handleAttachmentFileNameChange,
    handleAttachmentExternalUrlChange,
  };
}
