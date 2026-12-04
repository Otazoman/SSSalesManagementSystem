import { buildCsvContent, csvField, withBom } from "../../platform/csv/csv-writer";
import { PROGRESS_STAGE_KEYS, type ProgressRow, type ProgressStageKey } from "./progress.schema";

const ROOT_KIND_LABELS: Record<string, string> = {
  sales_order: "受注起点",
  quote: "見積起点(受注化前)",
  purchase_request: "購買申請起点",
  purchase_order: "発注起点",
};
const STAGE_LABELS: Record<ProgressStageKey, string> = {
  quote: "見積",
  sales_order: "受注",
  purchase_request: "購買申請",
  purchase_order: "発注",
  receipt_instruction: "入荷指示",
  item_receipt: "入荷",
  purchase_recognition: "仕入",
  shipment_instruction: "出荷指示",
  item_shipment: "出荷",
  sales_invoice: "売上",
  billing: "請求",
  payment: "支払",
};
const STATE_LABELS = { NONE: "", COMPLETED: "完了", IN_PROGRESS: "進行中" } as const;

export function buildProgressCsv(items: ProgressRow[]): string {
  const headers = [
    "起点種別",
    "起点伝票番号",
    "取引先",
    "件名",
    "プロジェクト",
    "案件状態",
    ...PROGRESS_STAGE_KEYS.flatMap((k) => [`${STAGE_LABELS[k]}伝票`, `${STAGE_LABELS[k]}状態`]),
    "次工程",
    "次工程担当",
  ];
  const lines = items.map((row) =>
    [
      csvField(ROOT_KIND_LABELS[row.rootKind] ?? row.rootKind),
      csvField(row.rootId),
      csvField(row.partnerName),
      csvField(row.title),
      csvField(row.projectName),
      csvField(row.caseState === "COMPLETED" ? "完了" : "進行中"),
      ...PROGRESS_STAGE_KEYS.flatMap((k) => {
        const status = row.stageStatuses[k];
        // REQ-013: 伝票が無い工程は、未起票なら「未起票」、案件の流れの対象外なら「―」
        const unissued = row.unissuedSteps.some((u) => u.stageKey === k);
        const label =
          status.state === "NONE"
            ? unissued
              ? "未起票"
              : "―"
            : STATE_LABELS[status.state] + (status.manual ? "(手動)" : "");
        return [csvField(row.stages[k].map((d) => d.id).join(" ")), csvField(label)];
      }),
      csvField(row.nextSteps.map((n) => STAGE_LABELS[n.stageKey]).join(" / ")),
      csvField(row.nextSteps.map((n) => n.assigneeName ?? "").join(" / ")),
    ].join(","),
  );
  return withBom(buildCsvContent(headers, lines));
}
