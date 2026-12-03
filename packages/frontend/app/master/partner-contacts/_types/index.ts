import type { PartnerContactRecord } from "shared/master/partner-contacts";
import { IdNameLookup } from "../../../_shared/types/lookup";

// 担当者1件(GET /api/partner-contacts の応答)。定義元は packages/shared/src/master/partner-contacts.ts
// (旧: contactType を4種類の union、customerId・status/documentTypes を任意にしていたが、実際の応答に合わせた)
export type ContactRecord = PartnerContactRecord;

export interface PartnerLookup {
  id: string;
  name: string;
  status: "active" | "temporary" | "suspended";
}

export type UserLookup = IdNameLookup;
