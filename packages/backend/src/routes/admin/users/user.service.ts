// src/routes/admin/users/user.service.ts
import { UserRepository } from "./user.repository";
import { Env } from "../../../types/env";
import { PaginationParams } from "../../../platform/http/pagination";
import type { AppContext } from "../../../platform/http/app-context";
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
    this.csvExport = new UserCsvExportService(this.list);
    this.account = new UserAccountService(repo, env, scope);
  }

  setupInitialAdmin(c: AppContext, input: SetupAdminInput) {
    return this.account.setupInitialAdmin(c, input);
  }

  getUserList(query: UserListQueryInput) {
    return this.list.getUserList(query);
  }

  getUserListPage(query: UserListQueryInput, params: PaginationParams) {
    return this.list.getUserListPage(query, params);
  }

  registerUser(c: AppContext, input: RegisterUserInput) {
    return this.account.registerUser(c, input);
  }

  exportCsvBuffer(c: AppContext, query: UserListQueryInput) {
    return this.csvExport.exportCsvBuffer(c, query);
  }

  bulkRegisterFromCsv(c: AppContext, file: File) {
    return this.account.bulkRegisterFromCsv(c, file);
  }

  updateUserProfile(c: AppContext, id: string, input: UpdateUserInput, operatorUserId?: string) {
    return this.account.updateUserProfile(c, id, input, operatorUserId);
  }

  suspendUser(c: AppContext, id: string, operatorUserId?: string) {
    return this.account.suspendUser(c, id, operatorUserId);
  }

  purgeUser(c: AppContext, id: string, operatorUserId?: string) {
    return this.account.purgeUser(c, id, operatorUserId);
  }
}
