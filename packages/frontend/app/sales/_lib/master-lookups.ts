// 販売の画面が、品目・取引先の1件を id で読むための口(PERF-13)。
// 全件の一覧は読まず、必要な id だけを by-ids で読む(読み方・キャッシュは _shared/hooks/master-row-batch と同じ)。
import { requestMasterRowById, requestMasterRowsByIds } from "../../_shared/hooks/master-row-batch";
import { PARTNER_BY_IDS_PATH, PRODUCT_BY_IDS_PATH } from "../../_shared/hooks/use-master-names";
import type { PartnerListRow, ProductListRow } from "../../_shared/types/master-rows";

/** 品目を id で1件読む。無ければ null */
export function loadProductRow(id: string): Promise<ProductListRow | null> {
  return requestMasterRowById<ProductListRow>(PRODUCT_BY_IDS_PATH, id);
}

/** 取引先を id で1件読む。無ければ null */
export function loadPartnerRow(id: string): Promise<PartnerListRow | null> {
  return requestMasterRowById<PartnerListRow>(PARTNER_BY_IDS_PATH, id);
}

/** 取引先名を id で読む。読めなければ id をそのまま返す(保存後の表示などに使う) */
export async function loadPartnerName(id: string): Promise<string> {
  try {
    const row = await loadPartnerRow(id);
    return row?.name ?? id;
  } catch {
    return id;
  }
}

/**
 * 旧データや別経路で入った明細の「マスタ選択 / 手入力」の種別を、品目マスタにあるかで決め直す(by-ids)。
 * マスタに無い id の明細は「手入力」に変える。読めなかった時は種別をそのままにする。
 * setItems は明細の配列の更新関数(useState の setter など)を渡す。
 */
export function settleMasterInputTypes<T extends { itemId: string; inputType: "MASTER" | "DIRECT" }>(
  setItems: (update: (prev: T[]) => T[]) => void,
  itemIds: readonly string[],
): void {
  const ids = [...new Set(itemIds.filter((id) => id !== ""))];
  if (ids.length === 0) return;
  void requestMasterRowsByIds<{ id: string }>(PRODUCT_BY_IDS_PATH, ids)
    .then((rows) => {
      const masterIds = new Set(rows.map((row) => row.id));
      setItems((prev) =>
        prev.map((item) =>
          item.inputType === "MASTER" && ids.includes(item.itemId) && !masterIds.has(item.itemId)
            ? { ...item, inputType: "DIRECT" }
            : item,
        ),
      );
    })
    .catch(() => undefined);
}
