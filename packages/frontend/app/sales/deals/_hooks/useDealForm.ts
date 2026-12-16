"use client";

import { useState } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import {
  AttendeeCandidates,
  DealAttendee,
  DealDetail,
  DealQuoteRef,
  DealStatus,
  DealTask,
  ProspectContact,
} from "../_types";
import { todayJst } from "shared/date/jst-date";
import { usePermissionContext } from "../../../_shared/app/permission-context";
import { useDealGroups } from "./useDealGroups";

const BASE = "/api/sales-deals";

// 添付ファイル1件の上限(backend と同じく、これを超えるものは添付できない)
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;

// 登録の前に選んだ添付ファイル(登録の時に送る)。送れなかったものは error を付けて残す
export interface PendingFile {
  key: string;
  file: File;
  error: string | null;
}

export interface DealFormState {
  id: string | null;
  partnerId: string;
  title: string;
  dealDate: string;
  startTime: string;
  endTime: string;
  location: string;
  memo: string;
  status: DealStatus;
  ownerEmployeeNumber: string;
  // 所属する商談グループ(REQ-034)。""=なし
  groupId: string;
  attendees: DealAttendee[];
  tasks: DealTask[];
  quotes: DealQuoteRef[];
}


// BUG-096: 新規登録の商談担当(自社)の初期値に、ログイン中のユーザーの従業員番号を渡す(省略時は空欄)
export const emptyDealForm = (ownerEmployeeNumber = ""): DealFormState => ({
  id: null,
  partnerId: "",
  title: "",
  dealDate: todayJst(),
  startTime: "",
  endTime: "",
  location: "",
  memo: "",
  status: "OPEN",
  ownerEmployeeNumber,
  groupId: "",
  attendees: [],
  tasks: [],
  quotes: [],
});

export interface NewProspectContact {
  name: string;
  departmentName: string;
  position: string;
  email: string;
  phone: string;
}

export const emptyProspectContact = (): NewProspectContact => ({
  name: "",
  departmentName: "",
  position: "",
  email: "",
  phone: "",
});

const nullIfEmpty = (value: string) => (value.trim() === "" ? null : value.trim());

// 商談の登録・編集フォーム。面談者(見込客担当者/取引先担当者/自社同席者/自由記入)・次回までのタスク・
// 見積の紐づけ・添付ファイルを扱う。見込客担当者は商談入力中にその場で登録できる
export function useDealForm(onSaved: () => Promise<void>) {
  const { user } = usePermissionContext();
  const [open, setOpen] = useState(false);
  // 商談グループの選択肢は、入力のモーダルを開いている間だけ読む(作成・名前の変更は下のように同じキーを読み直す)
  const groupApi = useDealGroups(open);
  const [form, setForm] = useState<DealFormState>(emptyDealForm());
  const [detail, setDetail] = useState<DealDetail | null>(null); // 保存済みの添付の表示用
  const [candidates, setCandidates] = useState<AttendeeCandidates>({ partnerContacts: [], prospectContacts: [] });
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadCandidates = async (partnerId: string) => {
    if (!partnerId) {
      setCandidates({ partnerContacts: [], prospectContacts: [] });
      return;
    }
    try {
      const attendeeList = await apiFetch<AttendeeCandidates>(
        `${BASE}/attendee-candidates?partnerId=${encodeURIComponent(partnerId)}`,
      );
      setCandidates(attendeeList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "候補の取得に失敗しました");
    }
  };

  const openNew = () => {
    // BUG-096: 新規登録の時だけ、商談担当(自社)にログイン中のユーザーを入れる(編集の時は保存済みの値のまま)
    setForm(emptyDealForm(user?.employeeNumber ?? ""));
    setDetail(null);
    setCandidates({ partnerContacts: [], prospectContacts: [] });
    setPendingFiles([]);
    setError("");
    setMessage("");
    setOpen(true);
  };

  // 保存済みの商談を読み直して、編集の状態にする(預かりファイルには触れない。失敗は呼び出し元が扱う)
  const loadDeal = async (id: string) => {
    const d = await apiFetch<DealDetail>(`${BASE}/${id}`);
    setDetail(d);
    setForm({
      id: d.id,
      partnerId: d.partnerId,
      title: d.title,
      dealDate: d.dealDate,
      startTime: d.startTime ?? "",
      endTime: d.endTime ?? "",
      location: d.location ?? "",
      memo: d.memo ?? "",
      status: d.status,
      ownerEmployeeNumber: d.ownerEmployeeNumber ?? "",
      groupId: d.group?.id ?? "",
      attendees: d.attendees,
      tasks: d.tasks,
      quotes: d.quotes,
    });
    await loadCandidates(d.partnerId);
  };

  // 利用者が商談を開く。別の商談に切り替わるので、預かりのファイルは空にする
  const openEdit = async (id: string) => {
    setError("");
    setMessage("");
    try {
      await loadDeal(id);
      setPendingFiles([]);
      setOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "商談の取得に失敗しました");
    }
  };

  // 保存・添付の送信の途中は閉じられない(閉じた後に openEdit がモーダルを開き直すのを防ぐ)
  const close = () => {
    if (saving || uploading) return;
    setOpen(false);
  };

  const change = <K extends keyof DealFormState>(key: K, value: DealFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  // 取引先を変えると、別の取引先の面談者・見積は紐づけられないためクリアする
  const changePartner = (partnerId: string) => {
    setForm((prev) => ({ ...prev, partnerId, attendees: [], quotes: [] }));
    void loadCandidates(partnerId);
  };

  // ---- 面談者 ----
  const addAttendee = (attendee: DealAttendee) =>
    setForm((prev) => {
      const duplicated = prev.attendees.some(
        (a) => a.kind === attendee.kind && (attendee.kind === "FREE" ? a.name === attendee.name : a.refId === attendee.refId),
      );
      return duplicated ? prev : { ...prev, attendees: [...prev.attendees, attendee] };
    });
  const removeAttendee = (index: number) =>
    setForm((prev) => ({ ...prev, attendees: prev.attendees.filter((_, i) => i !== index) }));

  // 見込客担当者をその場で登録し、そのまま面談者に追加する
  const createProspectContact = async (input: NewProspectContact): Promise<boolean> => {
    setError("");
    if (!form.partnerId) {
      setError("先に取引先(見込み客)を選択してください");
      return false;
    }
    if (!input.name.trim()) {
      setError("見込客担当者の氏名を入力してください");
      return false;
    }
    try {
      const res = await apiFetch<{ id: string }>(`${BASE}/prospect-contacts`, {
        method: "POST",
        json: {
          partnerId: form.partnerId,
          name: input.name.trim(),
          departmentName: nullIfEmpty(input.departmentName),
          position: nullIfEmpty(input.position),
          email: nullIfEmpty(input.email),
          phone: nullIfEmpty(input.phone),
        },
        defaultErrorMessage: "見込客担当者の登録に失敗しました",
      });
      const contact: ProspectContact = {
        id: res.id,
        partnerId: form.partnerId,
        name: input.name.trim(),
        departmentName: nullIfEmpty(input.departmentName),
        position: nullIfEmpty(input.position),
        email: nullIfEmpty(input.email),
        phone: nullIfEmpty(input.phone),
        memo: null,
      };
      setCandidates((prev) => ({ ...prev, prospectContacts: [...prev.prospectContacts, contact] }));
      addAttendee({
        kind: "PROSPECT_CONTACT",
        refId: contact.id,
        name: contact.name,
        note: [contact.departmentName, contact.position].filter(Boolean).join(" ") || null,
      });
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "見込客担当者の登録に失敗しました");
      return false;
    }
  };

  // ---- タスク ----
  const addTask = () =>
    setForm((prev) => ({
      ...prev,
      tasks: [...prev.tasks, { title: "", dueDate: null, assigneeEmployeeNumber: prev.ownerEmployeeNumber || null, isDone: false }],
    }));
  const changeTask = (index: number, patch: Partial<DealTask>) =>
    setForm((prev) => ({ ...prev, tasks: prev.tasks.map((t, i) => (i === index ? { ...t, ...patch } : t)) }));
  const removeTask = (index: number) =>
    setForm((prev) => ({ ...prev, tasks: prev.tasks.filter((_, i) => i !== index) }));

  // ---- 見積の紐づけ(選ぶと入り、もう一度選ぶと外れる) ----
  const toggleQuote = (quote: DealQuoteRef) =>
    setForm((prev) => ({
      ...prev,
      quotes: prev.quotes.some((q) => q.id === quote.id)
        ? prev.quotes.filter((q) => q.id !== quote.id)
        : [...prev.quotes, quote],
    }));

  // ---- 商談グループ(REQ-034) ----
  // 入力欄の「作成して選択」: 新しいグループを作り、そのまま商談の所属に選ぶ
  const createGroup = async (name: string): Promise<boolean> => {
    setError("");
    if (!name.trim()) {
      setError("商談グループ名を入力してください");
      return false;
    }
    try {
      const id = await groupApi.createGroup(name.trim());
      change("groupId", id);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "商談グループの登録に失敗しました");
      return false;
    }
  };

  // ---- 保存 ----
  const buildPayload = () => ({
    partnerId: form.partnerId,
    title: form.title.trim(),
    dealDate: form.dealDate,
    startTime: nullIfEmpty(form.startTime),
    endTime: nullIfEmpty(form.endTime),
    location: nullIfEmpty(form.location),
    memo: nullIfEmpty(form.memo),
    status: form.status,
    ownerEmployeeNumber: nullIfEmpty(form.ownerEmployeeNumber),
    // 保存のたびに送る(なしは null。省略すると更新で今の値を保つため、必ず送る)
    groupId: form.groupId || null,
    attendees: form.attendees.map((a) => ({ kind: a.kind, refId: a.refId, name: a.name, note: a.note })),
    tasks: form.tasks
      .filter((t) => t.title.trim() !== "")
      .map((t) => ({
        id: t.id,
        title: t.title.trim(),
        dueDate: t.dueDate || null,
        assigneeEmployeeNumber: t.assigneeEmployeeNumber || null,
        isDone: t.isDone,
      })),
    quoteIds: form.quotes.map((q) => q.id),
  });

  // BUG-081: 保存・添付の成功のたびに増やす(モーダルの「未保存の編集あり」を消し、保存後に閉じても破棄の確認を出さない)
  const [savedVersion, setSavedVersion] = useState(0);

  // 預かりのファイルを1つずつ送る(1つ失敗しても残りを続ける)。成功したものは預かりから消し、
  // 失敗したものは error を付けて残す。戻り値は失敗した件数
  const sendPendingFiles = async (dealId: string, targets: PendingFile[]): Promise<number> => {
    let failed = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        const item = targets[i];
        setUploadProgress({ current: i + 1, total: targets.length });
        const data = new FormData();
        data.append("file", item.file);
        try {
          await apiFetch(`${BASE}/${dealId}/attachments`, {
            method: "POST",
            body: data,
            defaultErrorMessage: "ファイルの添付に失敗しました",
          });
          setPendingFiles((prev) => prev.filter((p) => p.key !== item.key));
        } catch (err) {
          failed += 1;
          const reason = err instanceof Error ? err.message : "ファイルの添付に失敗しました";
          setPendingFiles((prev) => prev.map((p) => (p.key === item.key ? { ...p, error: reason } : p)));
        }
      }
    } finally {
      setUploadProgress(null);
    }
    return failed;
  };

  // 保存済みの商談の一覧・詳細を読み直して編集の状態にする。失敗はエラー欄に出す(true=読み直せた)
  const reloadDeal = async (id: string): Promise<boolean> => {
    try {
      await loadDeal(id);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "商談の取得に失敗しました");
      return false;
    }
  };

  const save = async () => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      if (form.id) {
        await apiFetch(`${BASE}/${form.id}`, {
          method: "PUT",
          json: buildPayload(),
          defaultErrorMessage: "商談の更新に失敗しました",
        });
        setMessage("商談を更新しました");
        await onSaved();
        await reloadDeal(form.id);
        setSavedVersion((v) => v + 1);
      } else {
        const res = await apiFetch<{ id: string }>(`${BASE}/register`, {
          method: "POST",
          json: buildPayload(),
          defaultErrorMessage: "商談の登録に失敗しました",
        });
        const dealId = res.id;
        // 1. 登録できたら、すぐに番号を入れる(後の読み直しが失敗しても、もう一度押した時に二重登録しないため)
        setForm((prev) => ({ ...prev, id: dealId }));
        // 2. 登録の前に選んだファイルを順に送る
        const files = pendingFiles;
        const failedCount = await sendPendingFiles(dealId, files);
        // 3. 一覧と詳細を読み直す(失敗して残ったファイルは消さない)
        await onSaved();
        await reloadDeal(dealId);
        // 4. 文言
        if (failedCount > 0) {
          setError(
            `商談は登録済みです。ファイルのうち${failedCount}件を送れませんでした(「もう一度送る」で再送できます)`,
          );
        } else {
          setMessage(files.length > 0 ? `商談を登録し、ファイルを${files.length}件添付しました` : "商談を登録しました");
        }
        // 5. 失敗が残っている間は増やさない(閉じる時に破棄の確認を出す)
        if (failedCount === 0) setSavedVersion((v) => v + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "商談の保存に失敗しました");
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  // ---- 添付ファイル ----
  // 登録の前に選んだファイルを預かる(登録の時に送る)。20MB を超えるものは預からない
  const addPendingFiles = (files: File[]) => {
    const rejected: string[] = [];
    const accepted: PendingFile[] = [];
    for (const file of files) {
      if (file.size > ATTACHMENT_MAX_BYTES) {
        rejected.push(`${file.name} は20MBを超えるため添付できません`);
      } else {
        accepted.push({ key: crypto.randomUUID(), file, error: null });
      }
    }
    if (accepted.length > 0) setPendingFiles((prev) => [...prev, ...accepted]);
    setError(rejected.join(" "));
  };

  const removePendingFile = (key: string) => setPendingFiles((prev) => prev.filter((p) => p.key !== key));

  // 送れなかった預かりのファイルだけを送り直す(商談は登録しない)
  const retryPendingFiles = async () => {
    if (!form.id || pendingFiles.length === 0) return;
    const dealId = form.id;
    setUploading(true);
    setError("");
    setMessage("");
    try {
      const failedCount = await sendPendingFiles(dealId, pendingFiles);
      try {
        setDetail(await apiFetch<DealDetail>(`${BASE}/${dealId}`));
        await onSaved();
      } catch (err) {
        setError(err instanceof Error ? err.message : "商談の取得に失敗しました");
      }
      if (failedCount === 0) {
        setMessage("添付ファイルを送信しました");
        // 全部送れたら、未保存の編集ありを消す(既存の添付と同じ扱い)
        setSavedVersion((v) => v + 1);
      } else {
        setError(`ファイルのうち${failedCount}件を送れませんでした。もう一度送るか、取り消してください`);
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  // ---- 添付ファイル(保存済みの商談のみ。選ぶとすぐ保存される) ----
  const uploadAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !form.id) return;
    setUploading(true);
    setError("");
    const data = new FormData();
    data.append("file", file);
    try {
      await apiFetch(`${BASE}/${form.id}/attachments`, {
        method: "POST",
        body: data,
        defaultErrorMessage: "ファイルの添付に失敗しました",
      });
      setDetail(await apiFetch<DealDetail>(`${BASE}/${form.id}`));
      await onSaved();
      // 添付はその場で保存されるため、ファイルの選択を「未保存の編集」に数えない
      setSavedVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ファイルの添付に失敗しました");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const removeAttachment = async (attachmentId: string) => {
    if (!form.id) return;
    setError("");
    try {
      await apiFetch(`${BASE}/${form.id}/attachments/${attachmentId}`, {
        method: "DELETE",
        defaultErrorMessage: "添付ファイルの削除に失敗しました",
      });
      setDetail(await apiFetch<DealDetail>(`${BASE}/${form.id}`));
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添付ファイルの削除に失敗しました");
    }
  };

  const canSave = !!form.partnerId && form.title.trim() !== "" && !!form.dealDate;

  return {
    open,
    form,
    detail,
    savedVersion,
    candidates,
    pendingFiles,
    uploadProgress,
    groups: groupApi.groups,
    masterLoadFailures: groupApi.masterLoadFailures,
    createGroup,
    saving,
    uploading,
    error,
    message,
    canSave,
    openNew,
    openEdit,
    close,
    change,
    changePartner,
    addAttendee,
    removeAttendee,
    createProspectContact,
    addTask,
    changeTask,
    removeTask,
    toggleQuote,
    save,
    uploadAttachment,
    addPendingFiles,
    removePendingFile,
    retryPendingFiles,
    removeAttachment,
  };
}
