// src/routes/admin/users/user.service.ts
import { UserRepository } from "./user.repository";
import { Env } from "../../../types/env";
import { PaginationParams } from "../../../platform/http/pagination";
import type { RequestScope } from "../../../platform/http/request-scope";
import type { SetupAdminInput, RegisterUserInput, UpdateUserInput, UserListQueryInput } from "./user.schema";
import { UserListService } from "./user-list.service";
import { UserCsvExportService } from "./user-csv-export.service";
import { UserAccountService } from "./user-account.service";

// ユーザー管理のまとめ役。役割ごとに3つの service に分けた。
// - user-account.service.ts : 認証・パスワード・セッション・ロールの割り当てに関わる書き込み(1ファイルに残す)
// - user-list.service.ts    : 一覧・検索(読み取り)
// - user-csv-export.service.ts : CSV の出力(読み取り)
// このクラスは同じ public メソッドを同じシグネチャで委譲する(ルーターからの呼び出し方は変えない)
export class UserService {
  private list: UserListService;
  private csvExport: UserCsvExportService;
  private account: UserAccountService;

  constructor(repo: UserRepository, env: Env, scope: RequestScope) {
    this.list = new UserListService(repo);
    this.csvExport = new UserCsvExportService(this.list, scope);
    this.account = new UserAccountService(repo, env, scope);
  }

  setupInitialAdmin(input: SetupAdminInput) {
    return this.account.setupInitialAdmin(input);
  }

  getUserList(query: UserListQueryInput) {
    return this.list.getUserList(query);
  }

  getUserListPage(query: UserListQueryInput, params: PaginationParams) {
    return this.list.getUserListPage(query, params);
  }

  getUsersByEmployeeNumbers(employeeNumbers: string[]) {
    return this.list.getUsersByEmployeeNumbers(employeeNumbers);
  }

  registerUser(input: RegisterUserInput) {
    return this.account.registerUser(input);
  }

  exportCsvBuffer(query: UserListQueryInput) {
    return this.csvExport.exportCsvBuffer(query);
  }

  bulkRegisterFromCsv(file: File) {
    return this.account.bulkRegisterFromCsv(file);
  }

  updateUserProfile(id: string, input: UpdateUserInput, operatorUserId?: string) {
    return this.account.updateUserProfile(id, input, operatorUserId);
  }

  suspendUser(id: string, operatorUserId?: string) {
    return this.account.suspendUser(id, operatorUserId);
  }

  purgeUser(id: string, operatorUserId?: string) {
    return this.account.purgeUser(id, operatorUserId);
  }
}
