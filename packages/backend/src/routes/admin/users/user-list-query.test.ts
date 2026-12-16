import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { usersRouter } from "./index";
import { signSessionToken } from "../../../platform/auth/session-token";

// ユーザー一覧(GET /api/users)の検索・並び替え・ページ分割の現状挙動を固定するキャラクタリゼーションテスト。
// 一覧の内部(SQL で絞る・ページ分割する)を変える前後で、この期待値が変わらないことを確かめる。
// 所属(departmentId)・権限(roleId)は、ユーザーの所属・権限の行(user_roles)のどれかが条件に合えば一致する。
// 所属と権限は別々に判定する(同じ行である必要はない)。所属は「今有効な部門」の行だけが一致し、期限切れの部門は一致しない。

const db = drizzle(env.DB, { schema });

const PAST = new Date("2000-01-01T00:00:00Z");
const EXPIRED = new Date("2001-01-01T00:00:00Z");

beforeEach(async () => {
  await db.delete(schema.userRoles);
  await db.delete(schema.users);
  await db.delete(schema.departments);
  await db.delete(schema.roles);

  const now = new Date();
  await db.insert(schema.roles).values([
    { id: "manager", name: "マネージャー", createdAt: now },
    { id: "staff", name: "担当者", createdAt: now },
    { id: "admin", name: "システム管理者", createdAt: now },
  ]);
  const audit = { createdBy: "system", updatedBy: "system", createdAt: now, updatedAt: now };
  await db.insert(schema.departments).values([
    { surrogateId: "S-A", id: "DEP-A", name: "営業部", validFrom: PAST, validTo: null, ...audit },
    { surrogateId: "S-B", id: "DEP-B", name: "総務部", validFrom: PAST, validTo: null, ...audit },
    { surrogateId: "S-OLD", id: "DEP-OLD", name: "旧部署", validFrom: PAST, validTo: EXPIRED, ...audit },
  ]);

  // 挿入順(rowid 順)が、並び替えなしのときの既定の順序になる
  const users: Array<{ id: string; employeeNumber: string; name: string; email: string; isActive: boolean }> = [
    { id: "u1", employeeNumber: "EMP001", name: "山田太郎", email: "u1@example.com", isActive: true },
    { id: "u2", employeeNumber: "EMP002", name: "佐藤花子", email: "sato@example.com", isActive: false },
    { id: "u3", employeeNumber: "EMP003", name: "鈴木一郎", email: "suzuki@example.com", isActive: true },
    { id: "u4", employeeNumber: "EMP004", name: "Tanaka", email: "tanaka@example.com", isActive: true },
    { id: "u5", employeeNumber: "EMP005", name: "山田次郎", email: "u5@example.com", isActive: true },
    { id: "u6", employeeNumber: "EMP006", name: "高橋", email: "u6@example.com", isActive: false },
  ];
  for (const u of users) {
    await db.insert(schema.users).values({ ...u, passwordHash: "x", createdAt: now, updatedAt: now });
  }
  await db.insert(schema.userRoles).values([
    { userId: "u1", roleId: "manager", departmentSurrogateId: "S-A" },
    { userId: "u2", roleId: "staff", departmentSurrogateId: "S-B" },
    { userId: "u2", roleId: "manager", departmentSurrogateId: "S-OLD" }, // 期限切れの部門
    { userId: "u3", roleId: "admin", departmentSurrogateId: null },
    { userId: "u3", roleId: "staff", departmentSurrogateId: "S-A" },
    { userId: "u4", roleId: "staff", departmentSurrogateId: "S-A" },
    { userId: "u4", roleId: "manager", departmentSurrogateId: "S-B" },
    { userId: "u6", roleId: "manager", departmentSurrogateId: "S-A" },
  ]);
});

type Row = {
  id: string;
  employeeNumber: string;
  name: string;
  isActive: boolean;
  relations: Array<{ departmentId: string | null; departmentName: string; roleId: string; roleName: string }>;
};

async function list(path: string, headers?: Record<string, string>) {
  return usersRouter.request(path, { headers }, env, createExecutionContext());
}
async function rows(path: string): Promise<Row[]> {
  const res = await list(path);
  expect(res.status).toBe(200);
  return (await res.json()) as Row[];
}
const empsOf = (rs: Array<{ employeeNumber: string }>) => rs.map((r) => r.employeeNumber);

describe("ユーザー一覧: 既定の絞り込み・並び", () => {
  it("status 未指定は有効なユーザーだけ。並び替えなしは挿入順(rowid 順)", async () => {
    expect(empsOf(await rows("/"))).toEqual(["EMP001", "EMP003", "EMP004", "EMP005"]);
  });

  it("status=inactive は無効なユーザーだけ。status=all は全件", async () => {
    expect(empsOf(await rows("/?status=inactive"))).toEqual(["EMP002", "EMP006"]);
    expect(empsOf(await rows("/?status=all"))).toEqual(["EMP001", "EMP002", "EMP003", "EMP004", "EMP005", "EMP006"]);
  });

  it("一覧の1件の形(id・employeeNumber・name・email・isActive・slackUserId・notificationChannel・loginOtpEnabled・relations)", async () => {
    const res = await list("/?status=all&employeeNumber=EMP004");
    const [u] = (await res.json()) as Array<Record<string, unknown>>;
    expect(Object.keys(u).sort()).toEqual(
      ["employeeNumber", "email", "id", "isActive", "loginOtpEnabled", "name", "notificationChannel", "relations", "slackUserId"].sort(),
    );
    expect(u).toMatchObject({ notificationChannel: "email", loginOtpEnabled: false, slackUserId: null });
  });
});

describe("ユーザー一覧: 文字の条件", () => {
  it("employeeNumber は部分一致で、英字は大文字小文字を区別しない", async () => {
    expect(empsOf(await rows("/?status=all&employeeNumber=emp00"))).toHaveLength(6);
    expect(empsOf(await rows("/?status=all&employeeNumber=004"))).toEqual(["EMP004"]);
  });

  it("name は既定で部分一致。nameMode=exact は完全一致", async () => {
    expect(empsOf(await rows("/?name=山田"))).toEqual(["EMP001", "EMP005"]);
    expect(empsOf(await rows("/?name=山田&nameMode=exact"))).toEqual([]);
    expect(empsOf(await rows("/?name=山田太郎&nameMode=exact"))).toEqual(["EMP001"]);
  });

  it("email は部分一致で大文字小文字を区別しない。emailMode=exact は完全一致(大文字小文字を区別する)", async () => {
    expect(empsOf(await rows("/?email=TANAKA"))).toEqual(["EMP004"]);
    expect(empsOf(await rows("/?email=TANAKA@example.com&emailMode=exact"))).toEqual([]);
    expect(empsOf(await rows("/?email=tanaka@example.com&emailMode=exact"))).toEqual(["EMP004"]);
  });

  it("前後の空白は除いて検索する(空白だけなら絞らない)", async () => {
    expect(empsOf(await rows("/?name=%20%20%E5%B1%B1%E7%94%B0%20%20"))).toEqual(["EMP001", "EMP005"]);
    expect(empsOf(await rows("/?employeeNumber=%20%20"))).toEqual(["EMP001", "EMP003", "EMP004", "EMP005"]);
  });

  it("条件同士は AND で絞る", async () => {
    expect(empsOf(await rows("/?name=山田&employeeNumber=EMP005"))).toEqual(["EMP005"]);
  });
});

describe("ユーザー一覧: 所属・権限の条件(JS 側の現状の判定を固定)", () => {
  it("departmentId は、その有効な部門に所属する行があるユーザーだけ(無効ユーザーは status で除外)", async () => {
    expect(empsOf(await rows("/?departmentId=DEP-A"))).toEqual(["EMP001", "EMP003", "EMP004"]);
    expect(empsOf(await rows("/?departmentId=DEP-A&status=all"))).toEqual(["EMP001", "EMP003", "EMP004", "EMP006"]);
  });

  it("期限切れの部門は departmentId で一致しない", async () => {
    expect(empsOf(await rows("/?departmentId=DEP-OLD&status=all"))).toEqual([]);
  });

  it("複数の所属を持つユーザーは、どの所属でも一致する", async () => {
    expect(empsOf(await rows("/?departmentId=DEP-B&status=all"))).toEqual(["EMP002", "EMP004"]);
  });

  it("roleId は権限の行で判定する(所属が期限切れでも権限は一致する)", async () => {
    expect(empsOf(await rows("/?roleId=admin&status=all"))).toEqual(["EMP003"]);
    expect(empsOf(await rows("/?roleId=manager&status=all"))).toEqual(["EMP001", "EMP002", "EMP004", "EMP006"]);
  });

  it("departmentId と roleId は別々に判定する(同じ行である必要はない)", async () => {
    // EMP004: DEP-A は staff の行で一致、manager は DEP-B の行で一致 → 両方の条件を満たす
    expect(empsOf(await rows("/?departmentId=DEP-A&roleId=manager&status=all"))).toEqual(["EMP001", "EMP004", "EMP006"]);
    expect(empsOf(await rows("/?departmentId=DEP-A&roleId=admin&status=all"))).toEqual(["EMP003"]);
  });

  it("relations は、条件に関係なくそのユーザーの全ての所属・権限を返す。期限切れの部門は departmentId null・名称未設定", async () => {
    const all = await rows("/?departmentId=DEP-A&status=all");
    const u4 = all.find((u) => u.employeeNumber === "EMP004")!;
    expect(u4.relations.map((r) => [r.departmentId, r.roleId]).sort()).toEqual([
      ["DEP-A", "staff"],
      ["DEP-B", "manager"],
    ]);
    const u2 = (await rows("/?status=all&employeeNumber=EMP002"))[0];
    expect(u2.relations.find((r) => r.roleId === "manager")).toMatchObject({
      departmentId: null,
      departmentName: "名称未設定",
    });
    const u3 = (await rows("/?status=all&employeeNumber=EMP003"))[0];
    expect(u3.relations.find((r) => r.roleId === "admin")).toMatchObject({
      departmentId: null,
      departmentName: "全社共通",
      roleName: "システム管理者",
    });
  });
});

describe("ユーザー一覧: 並び替え", () => {
  it("sortBy=employeeNumber の desc・asc", async () => {
    expect(empsOf(await rows("/?status=all&sortBy=employeeNumber&sortOrder=desc"))).toEqual(
      ["EMP006", "EMP005", "EMP004", "EMP003", "EMP002", "EMP001"],
    );
    expect(empsOf(await rows("/?status=all&sortBy=employeeNumber&sortOrder=asc"))).toEqual(
      ["EMP001", "EMP002", "EMP003", "EMP004", "EMP005", "EMP006"],
    );
  });

  it("sortBy=name は文字列の順(JS の既定の比較と同じ)", async () => {
    const names = (await rows("/?status=all&sortBy=name")).map((r) => r.name);
    expect(names).toEqual([...names].sort());
  });

  it("sortBy=isActive は同じ値の中では挿入順を保つ(安定した並び)", async () => {
    expect(empsOf(await rows("/?status=all&sortBy=isActive&sortOrder=asc"))).toEqual(
      ["EMP002", "EMP006", "EMP001", "EMP003", "EMP004", "EMP005"],
    );
    expect(empsOf(await rows("/?status=all&sortBy=isActive&sortOrder=desc"))).toEqual(
      ["EMP001", "EMP003", "EMP004", "EMP005", "EMP002", "EMP006"],
    );
  });

  it("許可されていない sortBy は無視され、挿入順のまま", async () => {
    expect(empsOf(await rows("/?sortBy=relations"))).toEqual(["EMP001", "EMP003", "EMP004", "EMP005"]);
  });

  it("複数キーの並び(先頭キーが同じ時だけ次のキーで比べる)", async () => {
    expect(empsOf(await rows("/?status=all&sortBy=isActive,employeeNumber&sortOrder=desc,desc"))).toEqual(
      ["EMP005", "EMP004", "EMP003", "EMP001", "EMP006", "EMP002"],
    );
  });
});

describe("ユーザー一覧: ページ分割(page/limit 指定時は {data, pagination})", () => {
  const ordered = "/?status=all&sortBy=employeeNumber&sortOrder=asc";

  it("2ページ目の中身と total・totalPages", async () => {
    const res = await list(`${ordered}&page=2&limit=2`);
    const body = (await res.json()) as { data: Row[]; pagination: Record<string, number> };
    expect(empsOf(body.data)).toEqual(["EMP003", "EMP004"]);
    expect(body.pagination).toEqual({ page: 2, limit: 2, total: 6, totalPages: 3 });
  });

  it("最後のページは残りだけ。範囲外のページは空配列(total は変わらない)", async () => {
    const last = (await (await list(`${ordered}&page=3&limit=2`)).json()) as { data: Row[] };
    expect(empsOf(last.data)).toEqual(["EMP005", "EMP006"]);
    const beyond = (await (await list(`${ordered}&page=9&limit=2`)).json()) as { data: Row[]; pagination: Record<string, number> };
    expect(beyond.data).toEqual([]);
    expect(beyond.pagination.total).toBe(6);
  });

  it("絞り込み後の件数で total・totalPages を数える(所属の条件を含む)", async () => {
    const body = (await (await list("/?departmentId=DEP-A&page=2&limit=2")).json()) as { data: Row[]; pagination: Record<string, number> };
    expect(empsOf(body.data)).toEqual(["EMP004"]);
    expect(body.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
  });

  it("ページ分割時も relations は全件分を返す", async () => {
    const body = (await (await list("/?status=all&employeeNumber=EMP004&page=1&limit=10")).json()) as { data: Row[] };
    expect(body.data[0].relations).toHaveLength(2);
  });

  it("page/limit は片方だけでも {data, pagination} になる(未指定側は既定値)", async () => {
    const body = (await (await list("/?page=1")).json()) as { data: Row[]; pagination: Record<string, number> };
    expect(body.pagination).toEqual({ page: 1, limit: 50, total: 4, totalPages: 1 });
  });
});

describe("ユーザー一覧: CSV 出力(同じ絞り込み・全件・ユーザーの行ごとに所属・権限を1行ずつ)", () => {
  it("departmentId で絞った人の、全ての所属・権限の行を出す", async () => {
    const res = await usersRouter.request("/csv-download?departmentId=DEP-A", {}, env, createExecutionContext());
    expect(res.status).toBe(200);
    const lines = (await res.text()).split("\n").filter((l) => l.trim() !== "");
    expect(lines.filter((l) => l.includes("EMP004"))).toHaveLength(2);
    expect(lines.filter((l) => l.includes("EMP003"))).toHaveLength(2);
    expect(lines.some((l) => l.includes("EMP002") || l.includes("EMP005"))).toBe(false);
  });
});

describe("ユーザー一覧: 権限(ログインしていれば誰でも読める。管理者でなくても200)", () => {
  it("管理者でない・権限の無いユーザーの cookie でも 200 と一覧を返す", async () => {
    const token = await signSessionToken(
      { userId: "u5", employeeNumber: "EMP005", name: "山田次郎", role: "staff", deptName: "", companyName: "", isAuditEnabled: false },
      await env.SESSION_SECRET.get(),
      3600,
    );
    const res = await list("/", { Cookie: `session_token=${token}` });
    expect(res.status).toBe(200);
    expect(empsOf((await res.json()) as Row[])).toEqual(["EMP001", "EMP003", "EMP004", "EMP005"]);
  });
});

// 追加(PERF-15): 候補検索(keyword)と従業員番号の一括取得(by-ids)
describe("ユーザー一覧: keyword(従業員番号または氏名に含まれる。他の条件と AND)", () => {
  it("氏名に含まれる行を返す(既定は有効なユーザーだけ)", async () => {
    expect(empsOf(await rows("/?keyword=山田"))).toEqual(["EMP001", "EMP005"]);
  });

  it("従業員番号に含まれる行を返す(英字は大文字小文字を区別しない)", async () => {
    expect(empsOf(await rows("/?keyword=emp004&status=all"))).toEqual(["EMP004"]);
    expect(empsOf(await rows("/?keyword=tanaka&status=all"))).toEqual(["EMP004"]);
  });

  it("他の条件(status・所属)と AND で絞る", async () => {
    expect(empsOf(await rows("/?keyword=山田&status=inactive"))).toEqual([]);
    expect(empsOf(await rows("/?keyword=山田&departmentId=DEP-A"))).toEqual(["EMP001"]);
  });

  it("keyword が空白だけなら絞らない", async () => {
    expect(empsOf(await rows("/?keyword=%20%20"))).toEqual(["EMP001", "EMP003", "EMP004", "EMP005"]);
  });
});

describe("ユーザー一覧: GET /by-ids(従業員番号指定・状態は問わない)", () => {
  it("指定した従業員番号の行を、一覧と同じ形で返す(無効なユーザーも含む・存在しない番号は無視)", async () => {
    const res = await list("/by-ids?ids=EMP006,NOPE,EMP001");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Row[];
    expect(empsOf(body)).toEqual(["EMP001", "EMP006"]);
    expect(Object.keys(body[0]).sort()).toEqual(
      ["employeeNumber", "email", "id", "isActive", "loginOtpEnabled", "name", "notificationChannel", "relations", "slackUserId"].sort(),
    );
    expect(body.find((u) => u.employeeNumber === "EMP006")).toMatchObject({ isActive: false });
  });

  it("所属・権限は指定したユーザーの分だけ付く(全ての所属・権限の行)", async () => {
    const body = (await (await list("/by-ids?ids=EMP004")).json()) as Row[];
    expect(body[0].relations.map((r) => [r.departmentId, r.roleId]).sort()).toEqual([
      ["DEP-A", "staff"],
      ["DEP-B", "manager"],
    ]);
  });

  it("ids が未指定・空なら []", async () => {
    expect(await (await list("/by-ids")).json()).toEqual([]);
    expect(await (await list("/by-ids?ids=")).json()).toEqual([]);
  });

  it("ids が200件を超えると400・件数の文言を返す。ちょうど200件は通る", async () => {
    const over = Array.from({ length: 201 }, (_, i) => `X${i}`).join(",");
    const res = await list(`/by-ids?ids=${over}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false, message: expect.stringContaining("200件まで") });
    const exact = Array.from({ length: 199 }, (_, i) => `X${i}`).join(",");
    expect(((await (await list(`/by-ids?ids=EMP001,${exact}`)).json()) as Row[]).map((u) => u.employeeNumber)).toEqual(["EMP001"]);
  });

  it("管理者でないユーザーの cookie でも 200(一覧と同じ権限)", async () => {
    const token = await signSessionToken(
      { userId: "u5", employeeNumber: "EMP005", name: "山田次郎", role: "staff", deptName: "", companyName: "", isAuditEnabled: false },
      await env.SESSION_SECRET.get(),
      3600,
    );
    const res = await list("/by-ids?ids=EMP002", { Cookie: `session_token=${token}` });
    expect(res.status).toBe(200);
    expect(empsOf((await res.json()) as Row[])).toEqual(["EMP002"]);
  });
});
