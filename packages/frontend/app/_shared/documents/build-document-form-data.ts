// 伝票の保存時に送る FormData。JSON(伝票の中身)を先に入れ、続けて選んだファイルを files[ファイル名] で入れる。
export function buildDocumentFormData(
  jsonField: string,
  json: unknown,
  selectedFiles: Record<string, File>,
): FormData {
  const formData = new FormData();
  formData.append(jsonField, JSON.stringify(json));
  Object.keys(selectedFiles).forEach((key) => {
    const file = selectedFiles[key];
    if (file) formData.append(`files[${file.name}]`, file);
  });
  return formData;
}
