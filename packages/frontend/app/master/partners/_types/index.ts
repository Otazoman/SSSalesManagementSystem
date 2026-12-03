import { AttachmentRecord } from "../../../_shared/types/attachment";
import type { PartnerRecord as PartnerRecordJson } from "shared/master/partners";

export type AttachmentItem = AttachmentRecord;

// ファームバンキング: 振込先口座(1取引先に複数持てる)。全銀「総合振込」フォーマット生成に使う
export interface BankAccountItem {
  id?: string;
  bankName: string;
  bankCode: string;
  branchName: string;
  branchCode: string;
  accountType: "ORDINARY" | "CURRENT";
  accountNumber: string;
  accountHolderName: string;
  isDefault: boolean;
  memo?: string;
}

// 取引先1件(GET /api/partners の応答)。定義元は packages/shared/src/master/partners.ts。
// 応答の項目は shared の定義と同じ(null 可の項目も含む)。下の4項目だけは画面の形(選択肢の union・
// 添付・口座の型)を残している: 実際の応答は type・status・storageType 等が string(DB の text)。
// status は更新時に active・temporary・suspended の3つに限る(shared の picklist)。
export type PartnerRecord = Omit<PartnerRecordJson, "type" | "status" | "attachments" | "bankAccounts"> & {
  type: PartnerType;
  status: "temporary" | "active" | "suspended";
  attachments: AttachmentItem[];
  bankAccounts: BankAccountItem[];
};

// PROSPECT=見込み客(追加要望M-1: 商談管理の対象。受注・売上・請求・購買の取引先には選べない。見積・商談では選べる)
export type PartnerType = "CUSTOMER" | "SUPPLIER" | "BOTH" | "PROSPECT" | "WAREHOUSE";
