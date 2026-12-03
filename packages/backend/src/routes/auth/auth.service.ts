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

  constructor(repo: AuthRepository, env: Env) {
    const failure = new AuthLoginFailureService(repo, env);
    this.sessionService = new AuthSessionService(repo, env);
    this.loginOtp = new AuthLoginOtpService(repo, env, failure, this.sessionService);
    this.passwordLogin = new AuthLoginService(repo, env, failure, this.sessionService, this.loginOtp);
    this.profile = new AuthProfileService(repo, env);
    this.profileOtp = new AuthProfileOtpService(repo, env);
  }

  async login(c: AppContext, input: LoginInput) {
    return this.passwordLogin.login(c, input);
  }

  async verifyLoginOtp(c: AppContext, input: VerifyLoginOtpInput) {
    return this.loginOtp.verifyLoginOtp(c, input);
  }

  async resendLoginOtp(c: AppContext, input: ResendLoginOtpInput) {
    return this.loginOtp.resendLoginOtp(c, input);
  }

  async getProfile(c: AppContext, session: SessionPayload | null) {
    return this.profile.getProfile(c, session);
  }

  async updateNotificationSettings(
    c: AppContext,
    session: SessionPayload | null,
    input: UpdateNotificationSettingsInput,
  ) {
    return this.profile.updateNotificationSettings(c, session, input);
  }

  async startProfileLoginOtp(c: AppContext, session: SessionPayload | null) {
    return this.profileOtp.startProfileLoginOtp(c, session);
  }

  async verifyProfileLoginOtp(
    c: AppContext,
    session: SessionPayload | null,
    input: VerifyProfileLoginOtpInput,
  ) {
    return this.profileOtp.verifyProfileLoginOtp(c, session, input);
  }

  async logout(c: AppContext) {
    return this.sessionService.logout(c);
  }
}
