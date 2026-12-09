// 品目の分類(分析用)の画面の状態と通信。一覧・登録/更新/削除・紐づけの保存・CSV の出力と取込。
import { useCallback, useMemo, useState } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { useCsvImport } from "../../../_shared/hooks/use-csv-import";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import type {
  CreateItemCategoryInput,
  ItemCategoryItemsResponse,
  ItemCategoryRecord,
  UpdateItemCategoryInput,
} from "shared/analytics/item-categories";
import { draftFrom, isDraftChanged, type AssignmentDraft, type ItemOption } from "../_lib/assignment-draft";

const BASE = "/api/analytics/item-categories";
const CATEGORY_CSV_PREFIX = "item_categories_export";
const ASSIGNMENT_CSV_PREFIX = "item_category_items_export";

const NO_ROWS: ItemCategoryRecord[] = [];
const NO_ITEM_OPTIONS: ItemOption[] = [];

/** enabled が false の間は、API を呼ばない(参照の権限が無い時)。 */
export function useItemCategories(enabled: boolean) {
  const [includeInactive, setIncludeInactive] = useState(false);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [saved, setSaved] = useState<AssignmentDraft>([]);
  const [draft, setDraft] = useState<AssignmentDraft>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();

  const reportError = useCallback((e: unknown) => {
    setMessage(undefined);
    setError(e instanceof Error ? e.message : "処理に失敗しました");
  }, []);

  // 分類の一覧(SWR)。無効の分類の表示が変わったら、新しい key で読む。結果が届くまで前の一覧を表示する。
  // 読み込みに失敗したら画面のエラーに出す(従来の取り直しと同じ)。書き込みの後は mutateRows で読み直す
  const rowsKey = enabled ? `${BASE}?includeInactive=${includeInactive ? "true" : "false"}` : null;
  const { data: rowsData, mutate: mutateRows } = useSWR<ItemCategoryRecord[]>(
    rowsKey,
    (url: string) => apiFetch<ItemCategoryRecord[]>(url, { defaultErrorMessage: "分類の一覧の取得に失敗しました" }),
    {
      ...MASTER_SWR_OPTIONS,
      keepPreviousData: true,
      onError: (e: unknown) => reportError(e),
    },
  );
  const rows = rowsData ?? NO_ROWS;

  // 品目の選択肢(参照の権限がある時だけ読む)。読めなかった時は空の一覧にする
  const { data: productsData } = useSWR<ItemOption[]>(
    enabled ? "/api/products" : null,
    (url: string) => apiFetch<ItemOption[]>(url),
    MASTER_SWR_OPTIONS,
  );
  const products = useMemo(
    () => (Array.isArray(productsData) ? productsData.map((p) => ({ id: p.id, name: p.name })) : NO_ITEM_OPTIONS),
    [productsData],
  );

  /** 分類を選んだ時、その分類の紐づけを読む */
  const selectCategory = useCallback(
    async (code: string | null) => {
      setSelectedCode(code);
      if (code === null) {
        setSaved([]);
        setDraft([]);
        return;
      }
      setLoadingItems(true);
      try {
        const res = await apiFetch<ItemCategoryItemsResponse>(`${BASE}/${encodeURIComponent(code)}/items`, {
          defaultErrorMessage: "紐づけの取得に失敗しました",
        });
        const list = res.items.map((i) => ({ id: i.itemId, name: i.name }));
        setSaved(draftFrom(list));
        setDraft(draftFrom(list));
      } catch (e) {
        reportError(e);
      } finally {
        setLoadingItems(false);
      }
    },
    [reportError],
  );

  const createCategory = async (input: CreateItemCategoryInput): Promise<boolean> => {
    setBusy(true);
    try {
      await apiFetch(BASE, { method: "POST", json: input, defaultErrorMessage: "登録に失敗しました" });
      setMessage("分類を登録しました");
      setError(undefined);
      await mutateRows();
      return true;
    } catch (e) {
      reportError(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const updateCategory = async (code: string, input: UpdateItemCategoryInput): Promise<boolean> => {
    setBusy(true);
    try {
      await apiFetch(`${BASE}/${encodeURIComponent(code)}`, { method: "PUT", json: input, defaultErrorMessage: "更新に失敗しました" });
      setMessage("分類を更新しました");
      setError(undefined);
      await mutateRows();
      return true;
    } catch (e) {
      reportError(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const deleteCategory = async (row: ItemCategoryRecord) => {
    const ok = await confirm(`分類「${row.name}」を削除します。紐づけた品目も外れます。よろしいですか？`);
    if (!ok) return;
    setBusy(true);
    try {
      await apiFetch(`${BASE}/${encodeURIComponent(row.code)}`, { method: "DELETE", defaultErrorMessage: "削除に失敗しました" });
      setMessage("分類を削除しました");
      setError(undefined);
      if (selectedCode === row.code) await selectCategory(null);
      await mutateRows();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };

  /** 編集中の紐づけを保存する(一覧の全体を送って置き換える) */
  const saveItems = async (): Promise<boolean> => {
    if (selectedCode === null) return false;
    setBusy(true);
    try {
      await apiFetch(`${BASE}/${encodeURIComponent(selectedCode)}/items`, {
        method: "PUT",
        json: { itemIds: draft.map((d) => d.id) },
        defaultErrorMessage: "紐づけの保存に失敗しました",
      });
      setSaved(draft);
      setMessage(`紐づけを保存しました(${draft.length} 件)`);
      setError(undefined);
      await mutateRows();
      return true;
    } catch (e) {
      reportError(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const { download, downloading } = useCsvDownload({ fileNamePrefix: CATEGORY_CSV_PREFIX, onError: (m) => setError(m) });
  const { download: downloadAssignments, downloading: downloadingAssignments } = useCsvDownload({
    fileNamePrefix: ASSIGNMENT_CSV_PREFIX,
    onError: (m) => setError(m),
  });

  const { importCsv: importCategories, importing: importingCategories } = useCsvImport({
    onSuccess: async () => {
      await mutateRows();
    },
    onMessage: (m) => { setError(undefined); setMessage(m); },
    onError: (m) => { setMessage(undefined); setError(m); },
  });
  const { importCsv: importAssignments, importing: importingAssignments } = useCsvImport({
    onSuccess: async () => {
      await mutateRows();
      if (selectedCode !== null) await selectCategory(selectedCode);
    },
    onMessage: (m) => { setError(undefined); setMessage(m); },
    onError: (m) => { setMessage(undefined); setError(m); },
  });

  return {
    rows,
    includeInactive,
    setIncludeInactive,
    products,
    selectedCode,
    selectCategory,
    saved,
    draft,
    setDraft,
    loadingItems,
    dirty: isDraftChanged(saved, draft),
    message,
    error,
    busy,
    createCategory,
    updateCategory,
    deleteCategory,
    saveItems,
    downloadCategories: () => download(`${BASE}/csv-download`),
    downloadAssignments: () => downloadAssignments(`${BASE}/assignments/csv-download`),
    downloading: downloading || downloadingAssignments,
    importCategories: (e: React.ChangeEvent<HTMLInputElement>) => importCategories(`${BASE}/bulk-register`, e),
    importAssignments: (e: React.ChangeEvent<HTMLInputElement>) => importAssignments(`${BASE}/assignments/bulk-register`, e),
    importing: importingCategories || importingAssignments,
  };
}
