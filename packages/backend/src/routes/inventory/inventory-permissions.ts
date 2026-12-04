import { screenPermissions, type ScreenPermission } from "../../platform/auth/screen-permission";

/**
 * TSK-008: 在庫の API の画面の権限(docs/architecture/backend.md の「業務 API の権限」)。他の業務と同じく、登録は create、
 * 編集・取消・メール送信・既存の伝票への操作は update、削除は delete で確かめる(2026-11-28 ユーザー確認済み)。
 * 在庫の画面はこれらのボタンをすべて登録の権限(canCreate)で出し分けているため、画面は TSK-020 で update に合わせて直す。
 * 倉庫間移動は、登録が出荷の画面、受け入れ・完了が入荷の画面の操作のため、その画面の権限で確かめる
 */
export const shippingPermission = screenPermissions("inventory_shipping");
export const receivingPermission = screenPermissions("inventory_receiving");
export const auditPermission = screenPermissions("inventory_audit");

/**
 * 在庫の照会のタブ(出荷・入荷・在庫棚卸の3画面にある)からの振替・返品・廃棄の登録。3画面のどれかの登録の権限があれば可。
 * 編集(PUT)は在庫棚卸の画面からだけのため auditPermission.create を使う
 */
export const stockAdjustmentFromInquiryPermission: readonly ScreenPermission[] = [
  shippingPermission.create,
  receivingPermission.create,
  auditPermission.create,
];
