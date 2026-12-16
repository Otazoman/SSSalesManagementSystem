import { toCsvBytes, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import type { UserListQueryInput } from "./user.schema";
import type { RequestScope } from "../../../platform/http/request-scope";
import { UserListService } from "./user-list.service";

const RESOURCE_KEY = "admin_users";

// ユーザーの CSV の出力(読み取りのみ)。対象の一覧は UserListService と同じ条件で読む
export class UserCsvExportService {
  constructor(
    private list: UserListService,
    private scope: RequestScope,
  ) {}

  async exportCsvBuffer(
    query: UserListQueryInput,
  ): Promise<Uint8Array<ArrayBuffer>> {
    // PERF-14: 部署・役割の条件は JS 側で絞るため SQL の LIMIT は付けず、絞った後の件数で判定する
    const users = assertCsvRowLimit(await this.list.getUserList(query));

    this.scope.recordAudit("EXPORT_USERS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: users.length,
    });

    const headers = [
      "employeeNumber",
      "name",
      "email",
      "departmentId",
      "roleId",
      "passwordRaw",
      "slackUserId",
      "notificationChannel",
      // REQ-004: ログイン時の OTP(true / false)
      "loginOtpEnabled",
    ];
    const rows: string[] = [];

    users.forEach((u) => {
      const emp = csvField(u.employeeNumber || "");
      const name = csvField(u.name || "");
      const email = csvField(u.email || "");
      const pass = `""`;
      const slackUserId = csvField(u.slackUserId || "");
      const channel = csvField(u.notificationChannel || "email");
      const loginOtp = csvField(u.loginOtpEnabled ? "true" : "false");

      if (u.relations.length === 0) {
        rows.push([emp, name, email, `""`, `""`, pass, slackUserId, channel, loginOtp].join(","));
      } else {
        u.relations.forEach((rel) => {
          const deptId = csvField(rel.departmentId || "");
          const roleId = csvField(rel.roleId || "");
          rows.push([emp, name, email, deptId, roleId, pass, slackUserId, channel, loginOtp].join(","));
        });
      }
    });

    return toCsvBytes(buildCsvContent(headers, rows));
  }
}
