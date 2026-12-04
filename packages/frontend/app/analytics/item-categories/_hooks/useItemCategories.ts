// 品目の分類(分析用)の画面の状態と通信。一覧・登録/更新/削除・紐づけの保存・CSV の出力と取込。
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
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

/** enabled が false の間は、API を呼ばない(参照の権限が無い時)。 */
export function useItemCategories(enabled: boolean) {
  const [rows, setRows] = useState<ItemCategoryRecord[]>([]);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [products, setProducts] = useState<ItemOption[]>([]);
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

  const fetchRows = useCallback(
    () =>
      apiFetch<ItemCategoryRecord[]>(`${BASE}?includeInactive=${includeInactive ? "true" : "false"}`, {
        defaultErrorMessage: "分類の一覧の取得に失敗しました",
      }),
    [includeInactive],
  );

  const loadRows = useCallback(async () => {
    try {
      setRows(await fetchRows());
    } catch (e) {
      reportError(e);
    }
  }, [fetchRows, reportError]);

  // 表示の条件(参照の権限・無効の分類の表示)が変わったら取り直す(結果が届いてから画面に反映する)
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchRows()
      .then((list) => {
        if (!cancelled) setRows(list);
      })
      .catch((e: unknown) => {
        if (!cancelled) reportError(e);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, fetchRows, reportError]);

  useEffect(() => {
    if (!enabled) return;
    apiFetch<ItemOption[]>("/api/products")
      .then((list) => setProducts(list.map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => setProducts([]));
  }, [enabled]);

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
      await loadRows();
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
      await loadRows();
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
      await loadRows();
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
      await loadRows();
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
    onSuccess: loadRows,
    onMessage: (m) => { setError(undefined); setMessage(m); },
    onError: (m) => { setMessage(undefined); setError(m); },
  });
  const { importCsv: importAssignments, importing: importingAssignments } = useCsvImport({
    onSuccess: async () => {
      await loadRows();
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
