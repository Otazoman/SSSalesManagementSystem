import { AuthRepository } from "./auth.repository";
import { Env } from "../../types/env";
import {
  LoginInput,
  ResendLoginOtpInput,
  UpdateNotificationSettingsInput,
  VerifyLoginOtpInput,
  VerifyProfileLoginOtpInput,
} from "./auth.schema";
import { SessionPayload } from "../../platform/auth/session-token";
import type { AppContext } from "../../platform/http/app-context";
import type { RequestScope } from "../../platform/http/request-scope";
import { AuthLoginFailureService } from "./auth-login-failure.service";
import { AuthSessionService } from "./auth-session.service";
import { AuthLoginOtpService } from "./auth-login-otp.service";
import { AuthLoginService } from "./auth-login.service";
import { AuthProfileService } from "./auth-profile.service";
import { AuthProfileOtpService } from "./auth-profile-otp.service";

export { resolveMaxFailedAttempts } from "./auth-login-failure.service";

// 認証の処理の入口(routes/auth/index.ts が使う)。処理は役割ごとのファイルに分けている(TSK-019 19-10)
export class AuthService {
  private passwordLogin: AuthLoginService;
  private loginOtp: AuthLoginOtpService;
  private profile: AuthProfileService;
  private profileOtp: AuthProfileOtpService;
  private sessionService: AuthSessionService;

  constructor(repo: AuthRepository, env: Env, scope: RequestScope) {
    const failure = new AuthLoginFailureService(repo, env);
    this.sessionService = new AuthSessionService(repo, env);
    this.loginOtp = new AuthLoginOtpService(repo, env, failure, this.sessionService, scope);
    this.passwordLogin = new AuthLoginService(repo, env, failure, this.sessionService, this.loginOtp);
    this.profile = new AuthProfileService(repo, env, scope);
    this.profileOtp = new AuthProfileOtpService(repo, env, scope);
  }

  async login(c: AppContext, input: LoginInput) {
    return this.passwordLogin.login(c, input);
  }

  async verifyLoginOtp(c: AppContext, input: VerifyLoginOtpInput) {
    return this.loginOtp.verifyLoginOtp(c, input);
  }

  async resendLoginOtp(input: ResendLoginOtpInput) {
    return this.loginOtp.resendLoginOtp(input);
  }

  async getProfile(session: SessionPayload | null) {
    return this.profile.getProfile(session);
  }

  async updateNotificationSettings(
    session: SessionPayload | null,
    input: UpdateNotificationSettingsInput,
  ) {
    return this.profile.updateNotificationSettings(session, input);
  }

  async startProfileLoginOtp(session: SessionPayload | null) {
    return this.profileOtp.startProfileLoginOtp(session);
  }

  async verifyProfileLoginOtp(
    session: SessionPayload | null,
    input: VerifyProfileLoginOtpInput,
  ) {
    return this.profileOtp.verifyProfileLoginOtp(session, input);
  }

  async logout(session: SessionPayload | null) {
    return this.sessionService.logout(session);
  }
}
