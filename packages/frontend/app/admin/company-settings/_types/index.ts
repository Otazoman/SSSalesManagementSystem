import { DOCUMENT_TYPES as ALL_DOCUMENT_TYPES } from "shared/id/document-types";
import type { CompanySettingsClientResponse } from "shared/admin/company-settings";

// 会社設定の画面の型は、取得API(GET /api/company-settings)の応答の定義(packages/shared の
// companySettingsClientResponseSchema)から導く。手書きの重複定義は持たない。
export type SystemSettings = CompanySettingsClientResponse;

export type DocumentNumberFormat = SystemSettings["document_number_formats"][string];

export type { DocumentTypeDefinition } from "shared/id/document-types";

// 伝票番号の種類の一覧は packages/shared/src/id/document-types.ts に1つだけ置く(backend の採番と共有)。
// 画面の会社設定に出すのは configurableOnScreen が true のもの(19種類。単体支払・返金・一時保管・倉庫間移動は出さない)
export const DOCUMENT_TYPES = ALL_DOCUMENT_TYPES.filter((d) => d.configurableOnScreen);

export interface UserProfile {
  id: string;
  name: string;
  roleId: string;
  deptName: string;
  companyName: string;
  permissions: string[];
}
