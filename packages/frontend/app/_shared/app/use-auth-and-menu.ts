// hooks/use-auth-and-menu.ts
import { useState, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useSWRConfig } from "swr";
import { UserState, MenuItem, MenuSection } from "../../types";
import { ApiFetchError, goToPasswordChangePage } from "../hooks/use-api-fetch";
import { MENU_CATEGORIES } from "shared/admin/menu-categories";
import { AUTH_PROFILE_KEY, useAuthProfileData } from "../data/use-auth-profile-data";
import {
  SCREEN_PERMISSIONS_KEY,
  useScreenPermissionsData,
  type ScreenPermissionEntry,
} from "../data/use-screen-permissions-data";
import { revalidateSharedIfStale } from "../data/swr-provider";

// 読み込み(SWR)の結果を、以前の Promise.allSettled の結果と同じ形にする(下の判断は以前のまま使う)
function isSettled(value: unknown, error: unknown): boolean {
  return value !== undefined || error !== undefined;
}
function toSettled<T>(value: T | undefined, error: unknown): PromiseSettledResult<T> {
  return error !== undefined
    ? { status: "rejected", reason: error }
    : { status: "fulfilled", value: value as T };
}

export function useAuthAndMenu(isAuthPage: boolean) {
  const pathname = usePathname();
  const [user, setUser] = useState<UserState | null>(null);
  const [loading, setLoading] = useState(true);
  const [menuSections, setMenuSections] = useState<MenuSection[]>([]);
  const [flatScreens, setFlatScreens] = useState<MenuItem[]>([]);
  // 直前の画面が認証画面(ログイン等)だったかどうか。layout は画面を移っても作り直されないため、
  // ログアウト→ログイン後に前の人のユーザー・メニューが残ったまま表示されるのを防ぐ判定に使う
  const wasAuthPageRef = useRef(false);

  // プロフィール・画面一覧は SWR で読む(認証画面では読まない)。読み込みの鮮度は各 hook の 30秒
  const { profile: profileValue, error: profileError } = useAuthProfileData(!isAuthPage);
  const { screens: screensValue, error: screensError } = useScreenPermissionsData<ScreenPermissionEntry>(
    !isAuthPage,
  );
  const { mutate } = useSWRConfig();
  // 画面を移るたびに、30秒以上前に読んだプロフィール・画面一覧は読み直す。
  // 最初の画面は上の hook が読むため、画面が変わった時だけ確かめる
  const prevPathnameRef = useRef(pathname);

  useEffect(() => {
    if (prevPathnameRef.current === pathname) return;
    prevPathnameRef.current = pathname;
    if (isAuthPage) return;
    revalidateSharedIfStale(mutate, [AUTH_PROFILE_KEY, SCREEN_PERMISSIONS_KEY]);
  }, [pathname, isAuthPage, mutate]);

  useEffect(() => {
    function fetchUserProfileAndMenus() {
      if (isAuthPage) {
        // 認証画面では前の人のユーザー・メニューを捨てる(次に非認証画面を開くまで残さない)
        wasAuthPageRef.current = true;
        setUser(null);
        setMenuSections([]);
        setFlatScreens([]);
        setLoading(false);
        return;
      }
      // 認証画面から来た直後は、新しいユーザーの取得が終わるまで「確認中」に戻す
      // (画面を移るだけの通常の遷移では loading を変えない)
      if (wasAuthPageRef.current) {
        wasAuthPageRef.current = false;
        setLoading(true);
      }
      // 両方の読み込みが終わるまで待つ(終わったら下の判断を1回行う。それまでは loading のまま)
      if (!isSettled(profileValue, profileError) || !isSettled(screensValue, screensError)) return;
      try {
        const profileResult = toSettled(profileValue, profileError);
        const screensResult = toSettled(screensValue, screensError);
        const isUnauthorized = (r: PromiseSettledResult<unknown>) =>
          r.status === "rejected" && r.reason instanceof ApiFetchError && r.reason.status === 401;
        const isPasswordChangeBlocked = (r: PromiseSettledResult<unknown>) =>
          r.status === "rejected" &&
          r.reason instanceof ApiFetchError &&
          r.reason.code === "PASSWORD_CHANGE_REQUIRED";

        // 初回のパスワードの変更が済んでいない時は、メニューを組まず変更の画面へ移す。
        // プロフィールの印で判断し、画面の一覧がサーバーに止められた(403)時も同じように移す
        if (
          (profileResult.status === "fulfilled" && profileResult.value?.mustChangePassword === true) ||
          isPasswordChangeBlocked(profileResult) ||
          isPasswordChangeBlocked(screensResult)
        ) {
          setUser(null);
          goToPasswordChangePage();
          return;
        }

        // 明確な未認証(401)の場合のみログイン画面へ強制遷移させる。
        // それ以外(5xx・wrangler devの一時的な接続断など)はcatch節で処理し、
        // セッションCookie自体は有効なまま強制ログアウトしないようにする
        // (以前は下のcatch節が「fetch自体の失敗」も「401」も区別せず全てログイン画面へ
        // 飛ばしていたため、開発環境でwrangler devの接続が一瞬途切れただけで
        // ログイン中のセッションが強制的に破棄されているように見える不具合があった)
        if (isUnauthorized(profileResult) || isUnauthorized(screensResult)) {
          setUser(null);
          if (!isAuthPage) window.location.href = "/login";
          return;
        }

        if (profileResult.status === "rejected") throw profileResult.reason;
        if (screensResult.status === "rejected") throw screensResult.reason;

        const profileData = profileResult.value;
        const screensData = screensResult.value;

        const normalizedRoleId = (
          profileData.roleId || "general_user"
        ).toLowerCase();
        const rawScreens = screensData.map((s) => ({
          title: s.name,
          icon: s.icon || "📄",
          path: s.path || "#",
          resource: s.resource,
          category: s.category,
        }));
        // REQ-011(2): 画面の中のタブ(一時保管など)は、権限の判定にだけ使い、メニューには出さない
        const menuScreens = rawScreens.filter(
          (_: unknown, i: number) => !screensData[i].hideFromMenu,
        );

        setUser({
          id: profileData.id,
          employeeNumber: profileData.employeeNumber || "",
          name: profileData.name || "未設定ユーザー",
          roleId: normalizedRoleId,
          deptName: profileData.deptName || "未配属",
          companyName: profileData.companyName || "サンプル 販売管理",
          permissions: profileData.permissions || [],
          departments: profileData.departments || [],
          isPartnerWfEnabled: profileData.isPartnerWfEnabled || false,
          isQuoteWfEnabled: profileData.isQuoteWfEnabled || false,
          isPartnerContactWfEnabled:
            profileData.isPartnerContactWfEnabled || false,
          isUnitWfEnabled: profileData.isUnitWfEnabled || false,
          isProjectWfEnabled: profileData.isProjectWfEnabled || false,
          isItemReorderSettingWfEnabled: profileData.isItemReorderSettingWfEnabled || false,
          isBillingWfEnabled: profileData.isBillingWfEnabled || false,
          isPaymentWfEnabled: profileData.isPaymentWfEnabled || false,
          isCashReceiptWfEnabled: profileData.isCashReceiptWfEnabled || false,
          isPaymentDisbursementWfEnabled: profileData.isPaymentDisbursementWfEnabled || false,
          isLocationWfEnabled: profileData.isLocationWfEnabled || false,
          isProductPriceWfEnabled:
            profileData.isProductPriceWfEnabled || false,
          isProductWfEnabled: profileData.isProductWfEnabled || false,
          isAccountWfEnabled: profileData.isAccountWfEnabled || false,
          isWarehouseWfEnabled: profileData.isWarehouseWfEnabled || false,
          isBusinessLocationWfEnabled:
            profileData.isBusinessLocationWfEnabled || false,
          isItemStructureWfEnabled:
            profileData.isItemStructureWfEnabled || false,
          isReceivingWfEnabled: profileData.isReceivingWfEnabled || false,
          isShippingWfEnabled: profileData.isShippingWfEnabled || false,
          isInventoryWfEnabled: profileData.isInventoryWfEnabled || false,
          isDamageWfEnabled: profileData.isDamageWfEnabled || false,
          isDisposalWfEnabled: profileData.isDisposalWfEnabled || false,
          isReturnWfEnabled: profileData.isReturnWfEnabled || false,
          isShippingInstructionWfEnabled: profileData.isShippingInstructionWfEnabled || false,
          isShippingResultWfEnabled: profileData.isShippingResultWfEnabled || false,
          isReceivingInstructionWfEnabled: profileData.isReceivingInstructionWfEnabled || false,
          isReceivingResultWfEnabled: profileData.isReceivingResultWfEnabled || false,
          isSalesOrderWfEnabled: profileData.isSalesOrderWfEnabled || false,
          isPurchaseRequisitionWfEnabled:
            profileData.isPurchaseRequisitionWfEnabled || false,
          isPurchaseOrderWfEnabled: profileData.isPurchaseOrderWfEnabled || false,
          isSalesInvoiceWfEnabled: profileData.isSalesInvoiceWfEnabled || false,
          isPurchaseRecognitionWfEnabled:
            profileData.isPurchaseRecognitionWfEnabled || false,
        });
        setFlatScreens(rawScreens);

        // セクション構築ロジック
        setMenuSections(
          MENU_CATEGORIES.map((c) => ({
            sectionTitle: c.label,
            items: menuScreens.filter((s) => s.category === c.key),
          })),
        );
      } catch (err) {
        // 💡 ここに来るのは「fetch自体が失敗した(ネットワーク一時エラー等)」または
        // 「401以外のエラーレスポンス」の場合。どちらも未認証と断定できないため、
        // 強制ログアウト・ログイン画面遷移はしない(上の401判定ブロックのみが遷移を担当する)
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    void fetchUserProfileAndMenus();
    // 読み込みの結果が変わった時(読み始め・読み直し・失敗)に判断し直す(以前は画面を移るたびに判断していた。読み直しは上の effect が行う)
  }, [isAuthPage, profileValue, profileError, screensValue, screensError]);

  return { user, loading, menuSections, flatScreens };
}
