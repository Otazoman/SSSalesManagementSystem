"use client";

import { useState } from "react";
import { Modal } from "../../../_shared/ui/Modal";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { TableScroll } from "../../../_shared/ui/TableScroll";
import { Button, buttonClass } from "../../../_shared/ui/Button";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import type { useDealGroups } from "../_hooks/useDealGroups";

const INPUT_CLASS =
  "border border-slate-400 rounded px-2 py-1.5 bg-white text-slate-900 placeholder-slate-500 text-base sm:text-xs";
const ROW_BUTTON = buttonClass({ variant: "secondary", size: "sm" });
const DANGER_BUTTON = buttonClass({ variant: "danger", size: "sm" });

interface DealGroupModalProps {
  open: boolean;
  onClose: () => void;
  groupApi: ReturnType<typeof useDealGroups>;
  canUpdate: boolean; // 名前の変更
  canDelete: boolean; // 削除
  // 変更の後に、一覧の表示(グループ名・絞り込み)を読み直す
  onChanged: () => Promise<void>;
  // 削除した後に呼ぶ(絞り込みに使っているグループなら外す)
  onRemoved: (id: string) => void;
}

// 商談グループの管理(REQ-034): 名前・件数の一覧、名前の変更、削除。削除しても商談は残る
export function DealGroupModal({ open, onClose, groupApi, canUpdate, canDelete, onChanged, onRemoved }: DealGroupModalProps) {
  const confirm = useConfirm();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  if (!open) return null;

  const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

  const rename = async (id: string) => {
    if (draftName.trim() === "") {
      setError("商談グループ名を入力してください");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await groupApi.renameGroup(id, draftName.trim());
      setEditingId(null);
      setMessage("商談グループの名前を変更しました");
      await onChanged();
    } catch (err) {
      setError(errorText(err, "商談グループの名前の変更に失敗しました"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!(await confirm("商談グループを削除します。グループ内の商談は削除されません。", { confirmLabel: "削除する" }))) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await groupApi.removeGroup(id);
      onRemoved(id);
      setMessage("商談グループを削除しました");
      await onChanged();
    } catch (err) {
      setError(errorText(err, "商談グループの削除に失敗しました"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="🗂 商談グループの管理" size="2xl" onClose={onClose}>
      <MessageBanner message={message} error={error} />
      <p className="text-xs text-slate-700">
        商談グループは、関連する商談をまとめるための名前です。名前を変えても、所属する商談は変わりません。
      </p>
      {groupApi.groups.length === 0 ? (
        <p className="text-xs text-slate-700">商談グループはまだありません。商談の登録・編集の画面で作成できます。</p>
      ) : (
        <TableScroll minWidth={480} className="overflow-y-auto max-h-[60vh]">
          <table className="w-full text-xs text-slate-900">
            <thead className="bg-slate-100 text-slate-900">
              <tr>
                {["商談グループ名", "商談の件数", "操作"].map((h) => (
                  <th key={h} className="px-3 py-2 text-left whitespace-nowrap sticky top-0 bg-slate-100">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {groupApi.groups.map((g) => (
                <tr key={g.id} className="align-middle">
                  <td className="px-3 py-2 font-semibold">
                    {editingId === g.id ? (
                      <input
                        type="text"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        className={`${INPUT_CLASS} w-full`}
                        aria-label="商談グループ名"
                      />
                    ) : (
                      g.name
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap font-mono">{g.dealCount}件</td>
                  <td className="px-3 py-2 whitespace-nowrap space-x-1">
                    {editingId === g.id ? (
                      <>
                        <Button size="sm" variant="primary" disabled={busy} onClick={() => void rename(g.id)}>
                          保存
                        </Button>
                        <button type="button" onClick={() => setEditingId(null)} className={ROW_BUTTON}>
                          取消
                        </button>
                      </>
                    ) : (
                      <>
                        {canUpdate && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setEditingId(g.id);
                              setDraftName(g.name);
                              setError("");
                            }}
                            className={ROW_BUTTON}
                          >
                            名前を変更
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" disabled={busy} onClick={() => void remove(g.id)} className={DANGER_BUTTON}>
                            削除
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <div className="flex justify-end">
        <button type="button" onClick={onClose} className={ROW_BUTTON}>
          閉じる
        </button>
      </div>
    </Modal>
  );
}
