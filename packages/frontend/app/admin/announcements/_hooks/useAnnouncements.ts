"use client";

import { useState, useCallback } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { todayJst } from "../../../_shared/jst-date";
import { useConfirm } from "../../../_shared/hooks/use-confirm";

export interface Announcement {
  id: string;
  title: string;
  body: string;
  publishDate: string;
  endDate: string | null;
  isImportant: boolean;
  isPublished: boolean;
  updatedAt: string;
}

export interface AnnouncementForm {
  title: string;
  body: string;
  publishDate: string;
  endDate: string;
  isImportant: boolean;
  isPublished: boolean;
}

export const emptyForm = (): AnnouncementForm => ({
  title: "",
  body: "",
  publishDate: todayJst(),
  endDate: "",
  isImportant: false,
  isPublished: true,
});

const NO_ITEMS: Announcement[] = [];

// ダッシュボード「システムからのお知らせ」の管理(登録・編集・削除)
export function useAnnouncements(enabled: boolean) {
  const confirm = useConfirm();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<AnnouncementForm>(emptyForm());
  const [saving, setSaving] = useState(false);

  // お知らせの一覧(伝票と同じ DOCUMENT の preset。保存・削除の後は load で読み直す)
  const { data, isValidating, mutate } = useSWR<Announcement[]>(
    enabled ? "/api/announcements" : null,
    (key: string) => swrFetcher(key) as Promise<Announcement[]>,
    {
      ...DOCUMENT_SWR_OPTIONS,
      onError: (err: unknown) =>
        setError(err instanceof Error ? err.message : "お知らせの取得に失敗しました"),
    },
  );
  const items = data ?? NO_ITEMS;
  // 有効になるまでは読み込み中として扱う(以前の useState(true) と同じ)
  const loading = !enabled || isValidating;

  const load = useCallback(async () => {
    await mutate();
  }, [mutate]);

  const changeForm = <K extends keyof AnnouncementForm>(key: K, value: AnnouncementForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const startEdit = (item: Announcement) => {
    setEditingId(item.id);
    setMessage("");
    setError("");
    setForm({
      title: item.title,
      body: item.body,
      publishDate: item.publishDate,
      endDate: item.endDate ?? "",
      isImportant: item.isImportant,
      isPublished: item.isPublished,
    });
  };

  const resetForm = () => {
    setEditingId(null);
    setForm(emptyForm());
  };

  const save = async () => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const payload = { ...form, endDate: form.endDate || null };
      if (editingId) {
        await apiFetch(`/api/announcements/${editingId}`, { method: "PUT", json: payload });
        setMessage("お知らせを更新しました");
      } else {
        await apiFetch("/api/announcements/register", { method: "POST", json: payload });
        setMessage("お知らせを登録しました");
      }
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存に失敗しました");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item: Announcement) => {
    if (!(await confirm(`お知らせ「${item.title}」を削除します。よろしいですか？`))) return;
    setError("");
    setMessage("");
    try {
      await apiFetch(`/api/announcements/${item.id}`, { method: "DELETE" });
      setMessage("お知らせを削除しました");
      if (editingId === item.id) resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "削除に失敗しました");
    }
  };

  return { items, loading, error, message, editingId, form, saving, changeForm, startEdit, resetForm, save, remove };
}
