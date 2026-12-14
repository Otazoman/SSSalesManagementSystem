import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import { accountsRouter as accountsRouterBase } from "../../routes/master/accounts/index";
import { AccountsRepository } from "../../routes/master/accounts/accounts.repository";
import { unitsRouter as unitsRouterBase } from "../../routes/master/units/index";
import { UnitsRepository } from "../../routes/master/units/units.repository";
import { rolesRouter } from "../../routes/admin/roles/index";
import { RolesRepository } from "../../routes/admin/roles/roles.repository";
import { productsRouter as productsRouterBase } from "../../routes/master/products/index";
import { ProductsRepository } from "../../routes/master/products/products.repository";
import { partnerDeliveryDestinationsRouter as partnerDeliveryDestinationsRouterBase } from "../../routes/master/partner-delivery-destinations/index";
import { PartnerDeliveryDestinationsRepository } from "../../routes/master/partner-delivery-destinations/partner-delivery-destinations.repository";
import { warehouseContactsRouter as warehouseContactsRouterBase } from "../../routes/master/warehouse-contacts/index";
import { WarehouseContactsRepository } from "../../routes/master/warehouse-contacts/warehouse-contacts.repository";
import { partnerContactsRouter as partnerContactsRouterBase } from "../../routes/master/partner-contacts/index";
import { PartnerContactsRepository } from "../../routes/master/partner-contacts/partner-contacts.repository";
import { partnersRouter as partnersRouterBase } from "../../routes/master/partners/index";
import { PartnersRepository } from "../../routes/master/partners/partners.repository";
import { asUserWithScreenPermissions, MASTER_SCREEN_RESOURCES } from "../../../test/support/screen-permission";

// BUG-133 の追補: 番号(主キー)の同時の保存で重なった時は、各 API の業務の文言に変えず、全て 409 の同じ文言を返す。
// 外部キー違反(実際の参照切れ)は、従来どおり各 API の文言(400)を返す。
// 主キーの重複は、DB の挿入・削除を spy で差し替え、D1 の実際のエラー文(.cause に入る形)を投げて再現する。

const accountsRouter = asUserWithScreenPermissions(accountsRouterBase, MASTER_SCREEN_RESOURCES);
const unitsRouter = asUserWithScreenPermissions(unitsRouterBase, MASTER_SCREEN_RESOURCES);
const productsRouter = asUserWithScreenPermissions(productsRouterBase, MASTER_SCREEN_RESOURCES);
const partnerDeliveryDestinationsRouter = asUserWithScreenPermissions(partnerDeliveryDestinationsRouterBase, MASTER_SCREEN_RESOURCES);
const warehouseContactsRouter = asUserWithScreenPermissions(warehouseContactsRouterBase, MASTER_SCREEN_RESOURCES);
const partnerContactsRouter = asUserWithScreenPermissions(partnerContactsRouterBase, MASTER_SCREEN_RESOURCES);
const partnersRouter = asUserWithScreenPermissions(partnersRouterBase, MASTER_SCREEN_RESOURCES);

const db = drizzle(env.DB, { schema });

const CONFLICT_MESSAGE = "番号が他の保存と重なりました。もう一度保存してください";

/** Drizzle と同じく、ドライバのエラーを "Failed query: ..." に包む(実際のエラーは .cause に入る) */
function wrapDriverError(driverMessage: string): Error {
  return new Error('Failed query: insert into "t" ... params: x', { cause: new Error(driverMessage) });
}

/** 主キーの1列の重複(実際の D1 の文) */
function duplicatePrimaryKey(table: string, column: string): Error {
  return wrapDriverError(
    `D1_ERROR: UNIQUE constraint failed: ${table}.${column}: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_PRIMARYKEY)`,
  );
}

/** 外部キー違反(実際の D1 の文) */
function foreignKeyViolation(): Error {
  return wrapDriverError("D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_FOREIGNKEY)");
}

function jsonInit(body: unknown, method = "POST"): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

type Routable = { request: (input: string, init?: RequestInit, e?: unknown, ctx?: ExecutionContext) => Response | Promise<Response> };

async function call(router: Routable, path: string, init?: RequestInit): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await router.request(path, init, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** 応答が 409・共通の文言であること */
async function expectConflict(res: Response) {
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ success: false, message: CONFLICT_MESSAGE });
}

beforeEach(async () => {
  const now = new Date();
  await db
    .insert(schema.users)
    .values({ id: "user-001", employeeNumber: "EMP001", email: "test@example.com", name: "テストユーザー", createdAt: now, updatedAt: now })
    .onConflictDoNothing();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AccountsRepository 経由: DELETE /:code(科目の削除)", () => {
  function spyDeletable(deleteError: Error) {
    vi.spyOn(AccountsRepository.prototype, "findByCode").mockResolvedValue({ code: "1000", status: "suspended" } as never);
    vi.spyOn(AccountsRepository.prototype, "delete").mockRejectedValue(deleteError);
  }

  it("主キーの重複は 409 の共通の文言を返す", async () => {
    spyDeletable(duplicatePrimaryKey("accounts", "code"));
    await expectConflict(await call(accountsRouter, "/1000", { method: "DELETE" }));
  });

  it("外部キー違反は従来どおり 400 の科目の文言を返す", async () => {
    spyDeletable(foreignKeyViolation());
    const res = await call(accountsRouter, "/1000", { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "この科目は品目や在庫トランザクションで既に使用されているため削除できません",
    });
  });
});

describe("UnitsRepository 経由: 単位の登録・削除", () => {
  // 単位の登録は、重複コードの事前チェックが無く、利用者の入力の重複も主キーの違反で届く。
  // そのため 409 にせず、既存のテスト(units/index.test.ts の「重複コード登録は400」)どおり 400 の文言のまま。
  it("登録: 主キーの重複(利用者の入力の重複を含む)は従来どおり 400 の単位の文言を返す", async () => {
    vi.spyOn(UnitsRepository.prototype, "createUnit").mockRejectedValue(duplicatePrimaryKey("units", "code"));
    const res = await call(unitsRouter, "/register", jsonInit({ code: "BOX", name: "箱" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, message: "重複した単位コード、または不正な入力です" });
  });

  it("登録: 外部キー違反は従来どおり 400 の単位の文言を返す", async () => {
    vi.spyOn(UnitsRepository.prototype, "createUnit").mockRejectedValue(foreignKeyViolation());
    const res = await call(unitsRouter, "/register", jsonInit({ code: "BOX", name: "箱" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, message: "重複した単位コード、または不正な入力です" });
  });

  it("削除: 主キーの重複は 409 の共通の文言を返す", async () => {
    vi.spyOn(UnitsRepository.prototype, "findUnitByCode").mockResolvedValue({ code: "BOX", status: "suspended" } as never);
    vi.spyOn(UnitsRepository.prototype, "deleteUnit").mockRejectedValue(duplicatePrimaryKey("units", "code"));
    await expectConflict(await call(unitsRouter, "/BOX", { method: "DELETE" }));
  });

  it("削除: 外部キー違反は従来どおり 400 の単位の文言を返す", async () => {
    vi.spyOn(UnitsRepository.prototype, "findUnitByCode").mockResolvedValue({ code: "BOX", status: "suspended" } as never);
    vi.spyOn(UnitsRepository.prototype, "deleteUnit").mockRejectedValue(foreignKeyViolation());
    const res = await call(unitsRouter, "/BOX", { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "この単位は、すでに品目マスタ等で参照されているため削除できません",
    });
  });
});

describe("RolesRepository 経由: DELETE /:id(ロールの削除)", () => {
  it("主キーの重複は 409 の共通の文言を返す(文言の連結「削除エラーが発生しました」は付かない)", async () => {
    vi.spyOn(RolesRepository.prototype, "deleteRole").mockRejectedValue(duplicatePrimaryKey("roles", "id"));
    await expectConflict(await call(rolesRouter, "/manager", { method: "DELETE" }));
  });

  it("外部キー違反は従来どおり 400 のロールの文言を返す", async () => {
    vi.spyOn(RolesRepository.prototype, "deleteRole").mockRejectedValue(foreignKeyViolation());
    const res = await call(rolesRouter, "/manager", { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message:
        "このロールは、既にユーザーに割り当てられているか、承認フローの定義で使用されているため削除できません。先に該当する設定を変更してください。",
    });
  });
});

describe("ProductsService 経由: POST /bulk-register(品目のCSV取込)", () => {
  const csvBody = { csvData: "id,name,baseUnitCode,taxCategoryCode\nITEM-A,品目A,pcs,TAX_10" };

  beforeEach(async () => {
    // 品目の既定の基本単位(pcs)を登録しておく(無いと、参照先の確認で先に止まる)
    const now = new Date();
    await db
      .insert(schema.units)
      .values({ code: "pcs", name: "個", createdBy: "user-001", createdAt: now, updatedBy: "user-001", updatedAt: now })
      .onConflictDoNothing();
  });

  it("主キーの重複は 409 の共通の文言を返す(案内文に変えない)", async () => {
    vi.spyOn(ProductsRepository.prototype, "importProductRow").mockRejectedValue(duplicatePrimaryKey("master_products", "item_id"));
    await expectConflict(await call(productsRouter, "/bulk-register", jsonInit(csvBody)));
  });

  it("外部キー違反は従来どおり、マスタ同期エラーの案内文(400)を返す", async () => {
    vi.spyOn(ProductsRepository.prototype, "importProductRow").mockRejectedValue(foreignKeyViolation());
    const res = await call(productsRouter, "/bulk-register", jsonInit(csvBody));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { success: boolean; message: string };
    expect(body.success).toBe(false);
    expect(body.message).toContain("【マスタ同期エラー】品目コード [ITEM-A]");
  });
});

describe("PartnerDeliveryDestinations: 納品先の登録・削除", () => {
  it("登録: 主キーの重複は 409 の共通の文言を返す", async () => {
    vi.spyOn(PartnerDeliveryDestinationsRepository.prototype, "findPartnerById").mockResolvedValue({ id: "PARTNER-1" } as never);
    vi.spyOn(PartnerDeliveryDestinationsRepository.prototype, "create").mockRejectedValue(
      duplicatePrimaryKey("partner_delivery_destinations", "id"),
    );
    await expectConflict(
      await call(partnerDeliveryDestinationsRouter, "/register", jsonInit({ partnerId: "PARTNER-1", name: "東京支店" })),
    );
  });

  it("登録: 外部キー違反は従来どおり 400 の取引先の文言を返す", async () => {
    vi.spyOn(PartnerDeliveryDestinationsRepository.prototype, "findPartnerById").mockResolvedValue({ id: "PARTNER-1" } as never);
    vi.spyOn(PartnerDeliveryDestinationsRepository.prototype, "create").mockRejectedValue(foreignKeyViolation());
    const res = await call(partnerDeliveryDestinationsRouter, "/register", jsonInit({ partnerId: "PARTNER-1", name: "東京支店" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "登録エラー: 指定された取引先コードがマスタに存在しません",
    });
  });

  it("削除: 主キーの重複は 409 の共通の文言を返す", async () => {
    vi.spyOn(PartnerDeliveryDestinationsRepository.prototype, "findById").mockResolvedValue({ id: "D-1", status: "suspended" } as never);
    vi.spyOn(PartnerDeliveryDestinationsRepository.prototype, "delete").mockRejectedValue(
      duplicatePrimaryKey("partner_delivery_destinations", "id"),
    );
    await expectConflict(await call(partnerDeliveryDestinationsRouter, "/D-1", { method: "DELETE" }));
  });

  it("削除: 外部キー違反は従来どおり 400 の文言を返す", async () => {
    vi.spyOn(PartnerDeliveryDestinationsRepository.prototype, "findById").mockResolvedValue({ id: "D-1", status: "suspended" } as never);
    vi.spyOn(PartnerDeliveryDestinationsRepository.prototype, "delete").mockRejectedValue(foreignKeyViolation());
    const res = await call(partnerDeliveryDestinationsRouter, "/D-1", { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "このデータは他の処理から参照されているため削除できません",
    });
  });
});

describe("WarehouseContacts: 倉庫連絡先の登録・削除", () => {
  const warehouseBody = { warehouseId: "W-1", name: "担当A", email: "a@example.com", phone: null, isEmailTarget: true, memo: null };

  it("登録: 主キーの重複は 409 の共通の文言を返す", async () => {
    vi.spyOn(WarehouseContactsRepository.prototype, "findWarehouseById").mockResolvedValue({ id: "W-1" } as never);
    vi.spyOn(WarehouseContactsRepository.prototype, "create").mockRejectedValue(duplicatePrimaryKey("warehouse_contacts", "id"));
    await expectConflict(await call(warehouseContactsRouter, "/register", jsonInit(warehouseBody)));
  });

  it("登録: 外部キー違反は従来どおり 400 の倉庫の文言を返す", async () => {
    vi.spyOn(WarehouseContactsRepository.prototype, "findWarehouseById").mockResolvedValue({ id: "W-1" } as never);
    vi.spyOn(WarehouseContactsRepository.prototype, "create").mockRejectedValue(foreignKeyViolation());
    const res = await call(warehouseContactsRouter, "/register", jsonInit(warehouseBody));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, message: "登録エラー: 指定された倉庫コードがマスタに存在しません" });
  });

  it("削除: 主キーの重複は 409 の共通の文言を返す", async () => {
    vi.spyOn(WarehouseContactsRepository.prototype, "findById").mockResolvedValue({ id: "WC-1", status: "suspended" } as never);
    vi.spyOn(WarehouseContactsRepository.prototype, "delete").mockRejectedValue(duplicatePrimaryKey("warehouse_contacts", "id"));
    await expectConflict(await call(warehouseContactsRouter, "/WC-1", { method: "DELETE" }));
  });

  it("削除: 外部キー違反は従来どおり 400 の文言を返す", async () => {
    vi.spyOn(WarehouseContactsRepository.prototype, "findById").mockResolvedValue({ id: "WC-1", status: "suspended" } as never);
    vi.spyOn(WarehouseContactsRepository.prototype, "delete").mockRejectedValue(foreignKeyViolation());
    const res = await call(warehouseContactsRouter, "/WC-1", { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "このデータは他の処理から参照されているため削除できません",
    });
  });
});

describe("PartnerContacts: 取引先担当者の登録・削除・CSV取込", () => {
  const contactBody = {
    id: "C-1",
    partnerId: "P-1",
    contactType: "SALES",
    internalUserId: null,
    name: "担当者1",
    email: null,
    phone: null,
    fax: null,
    departmentName: null,
    isEmailTarget: true,
    memo: null,
  };

  it("登録: 主キーの重複は 409 の共通の文言を返す", async () => {
    vi.spyOn(PartnerContactsRepository.prototype, "findPartnerById").mockResolvedValue({ id: "P-1", name: "取引先1", status: "active" } as never);
    vi.spyOn(PartnerContactsRepository.prototype, "create").mockRejectedValue(duplicatePrimaryKey("partner_contacts", "id"));
    await expectConflict(await call(partnerContactsRouter, "/register", jsonInit(contactBody)));
  });

  it("登録: 外部キー違反は従来どおり 400 の取引先・自社ユーザーの文言を返す", async () => {
    vi.spyOn(PartnerContactsRepository.prototype, "findPartnerById").mockResolvedValue({ id: "P-1", name: "取引先1", status: "active" } as never);
    vi.spyOn(PartnerContactsRepository.prototype, "create").mockRejectedValue(foreignKeyViolation());
    const res = await call(partnerContactsRouter, "/register", jsonInit(contactBody));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "登録エラー: 指定された取引先コード、または自社ユーザーIDがマスタに存在しないため紐付けできません",
    });
  });

  it("削除: 主キーの重複は 409 の共通の文言を返す", async () => {
    vi.spyOn(PartnerContactsRepository.prototype, "findById").mockResolvedValue({ id: "C-1", status: "suspended" } as never);
    vi.spyOn(PartnerContactsRepository.prototype, "delete").mockRejectedValue(duplicatePrimaryKey("partner_contacts", "id"));
    await expectConflict(await call(partnerContactsRouter, "/C-1", { method: "DELETE" }));
  });

  it("削除: 外部キー違反は従来どおり 400 の文言を返す", async () => {
    vi.spyOn(PartnerContactsRepository.prototype, "findById").mockResolvedValue({ id: "C-1", status: "suspended" } as never);
    vi.spyOn(PartnerContactsRepository.prototype, "delete").mockRejectedValue(foreignKeyViolation());
    const res = await call(partnerContactsRouter, "/C-1", { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "このデータは他の処理から参照されているため削除できません",
    });
  });
});

describe("Partners: 取引先の登録・物理削除(purge)", () => {
  const partnerBody = { id: "P-1", name: "取引先1", type: "CUSTOMER", status: "active" };

  it("登録: 主キーの重複は 409 の共通の文言を返す", async () => {
    vi.spyOn(PartnersRepository.prototype, "create").mockRejectedValue(duplicatePrimaryKey("partners", "id"));
    await expectConflict(await call(partnersRouter, "/register", jsonInit(partnerBody)));
  });

  it("登録: 外部キー違反は従来どおり 400 の重複・不正入力の文言を返す", async () => {
    vi.spyOn(PartnersRepository.prototype, "create").mockRejectedValue(foreignKeyViolation());
    const res = await call(partnersRouter, "/register", jsonInit(partnerBody));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, message: "登録エラー: 重複または不正な入力値が存在します" });
  });

  it("物理削除: 主キーの重複は 409 の共通の文言を返す", async () => {
    vi.spyOn(PartnersRepository.prototype, "findById").mockResolvedValue({ id: "P-1", status: "suspended" } as never);
    vi.spyOn(PartnersRepository.prototype, "delete").mockRejectedValue(duplicatePrimaryKey("partners", "id"));
    await expectConflict(await call(partnersRouter, "/P-1/purge", { method: "DELETE" }));
  });

  it("物理削除: 外部キー違反は従来どおり 400 の文言を返す", async () => {
    vi.spyOn(PartnersRepository.prototype, "findById").mockResolvedValue({ id: "P-1", status: "suspended" } as never);
    vi.spyOn(PartnersRepository.prototype, "delete").mockRejectedValue(foreignKeyViolation());
    const res = await call(partnersRouter, "/P-1/purge", { method: "DELETE" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      message: "この取引先は担当者や他データから参照されているため削除できません",
    });
  });
});
