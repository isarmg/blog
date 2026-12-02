import { getLocale, languageLabel, switchLanguage, t, validationMessage } from "../../shared/i18n";
import {
  Component, useCallback, useEffect, useId, useRef, useState,
  type FormEvent, type ReactNode,
} from "react";
import {
  Button, ErrorState, FormField, IconButton, PageHeader, TextField, Toast,
} from "../ui";
import type { AdministratorApiClient } from "../../api/administrator-client";
import { useAdministratorSession } from "../../api/administrator-session";
import { HeaderActionsContext, HeaderNavigationContext } from "./workspace";
import { AccountSettings } from "./account";
import { ThemeToggle, LoginControls } from "./theme";
import { AdminApplicationContext } from "./context";

export { HeaderActions, HeaderNavigation } from "./workspace";
export { AccountPage } from "./account";
export { useAdminApplication } from "./context";

type AdminApplicationOptions = {
  client: AdministratorApiClient;
  /** Local route selected immediately after a successful administrator login. */
  loginLandingHref: string;
  routes: ReactNode;
};
const TOAST_AUTO_DISMISS_MS = 5_000;

class ApplicationErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(previous: { resetKey?: string }) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorState onRetry={() => this.setState({ failed: false })}>
        {t("无法显示此页面。", "This page could not be displayed.")}
      </ErrorState>
    );
  }
}

export function createAdminApplication(options: AdminApplicationOptions) {
  if (!/^(?:\/(?!\/)|#)/.test(options.loginLandingHref)
      || /[\\\u0000-\u0020\u007f]/.test(options.loginLandingHref)) {
    throw new TypeError("Login landing route must be a local link");
  }
  return function BlogAdminApplication() {
    return (
      <ApplicationErrorBoundary>
        <AdminShell {...options} />
      </ApplicationErrorBoundary>
    );
  };
}

function AdminShell({ client, loginLandingHref, routes }: AdminApplicationOptions) {
  const session = useAdministratorSession(client);
  const [accountUpdated, setAccountUpdated] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);
  const sequence = useRef(0);
  const toastTimers = useRef(new Map<number, number>());
  const [headerActions, setHeaderActions] = useState<HTMLDivElement | null>(null);
  const [headerNavigation, setHeaderNavigation] = useState<HTMLDivElement | null>(null);
  const [loginLandingPending, setLoginLandingPending] = useState(false);
  const [location, setLocation] = useState(() => window.location.pathname + window.location.hash);
  useEffect(() => {
    if (session.phase === "authenticated" && loginLandingPending) {
      const landing = new URL(loginLandingHref, window.location.href);
      if (new URL(window.location.href).searchParams.has("lang")) {
        landing.searchParams.set("lang", getLocale());
      }
      window.history.replaceState(null, "", landing.pathname + landing.search + landing.hash);
      setLocation(window.location.pathname + window.location.hash);
      setLoginLandingPending(false);
    }
  }, [session.phase, loginLandingPending, loginLandingHref]);
  useEffect(() => {
    const root = document.documentElement;
    const { blogAppearance, blogSelection } = root.dataset;
    root.dataset.blogAppearance = "content-blocks";
    root.dataset.blogSelection = "underline";
    return () => {
      if (blogAppearance === undefined) delete root.dataset.blogAppearance;
      else root.dataset.blogAppearance = blogAppearance;
      if (blogSelection === undefined) delete root.dataset.blogSelection;
      else root.dataset.blogSelection = blogSelection;
    };
  }, []);
  const dismissToast = useCallback((id: number) => {
    const timer = toastTimers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts(current => current.filter(item => item.id !== id));
  }, []);
  useEffect(() => () => {
    for (const timer of toastTimers.current.values()) window.clearTimeout(timer);
    toastTimers.current.clear();
  }, []);
  const notify = useCallback((message: string) => {
    const id = ++sequence.current;
    setToasts(current => [...current.slice(-4), { id, message: message.slice(0, 512) }]);
    toastTimers.current.set(id, window.setTimeout(() => {
      toastTimers.current.delete(id);
      setToasts(current => current.filter(item => item.id !== id));
    }, TOAST_AUTO_DISMISS_MS));
  }, []);
  useEffect(() => {
    const changed = () => setLocation(window.location.pathname + window.location.hash);
    window.addEventListener("popstate", changed);
    window.addEventListener("hashchange", changed);
    return () => {
      window.removeEventListener("popstate", changed);
      window.removeEventListener("hashchange", changed);
    };
  }, []);
  useEffect(() => {
    if (session.phase !== "authenticated") {
      for (const timer of toastTimers.current.values()) window.clearTimeout(timer);
      toastTimers.current.clear();
      setToasts([]);
    }
    if (session.phase === "authenticated" && accountUpdated) setAccountUpdated(false);
  }, [session.phase, accountUpdated]);

  async function login(username: string, password: string) {
    setLoginLandingPending(true);
    try {
      await session.login(username, password);
    } catch (error) {
      setLoginLandingPending(false);
      throw error;
    }
  }

  async function logout() {
    setLogoutPending(true);
    try {
      await session.logout();
    } catch {
      // The session controller publishes the unconfirmed sign-out for display.
    } finally {
      setLogoutPending(false);
    }
  }

  const identity = <div className="blog-product-identity"><strong>blog</strong></div>;
  if (session.phase === "loading" || (session.phase === "authenticated" && loginLandingPending)) {
    return <ApplicationBootScreen />;
  }
  if (session.phase !== "authenticated") {
    return (
      <div className="blog-auth-shell">
        <div
          className="blog-auth-language"
          style={{ position: "absolute", insetBlockStart: "1rem", insetInlineEnd: "1rem" }}
        >
          <LoginControls><LanguageToggle /></LoginControls>
        </div>
        <div className="blog-auth-content">
          {accountUpdated && (
            <p role="status">
              {t("账号已更新，请使用新账号信息登录。", "Account updated. Sign in with your updated credentials.")}
            </p>
          )}
          {session.phase === "anonymous_logout_unconfirmed" && (
            <ErrorState onRetry={() => void logout()} retryLabel={t("重试退出", "Retry sign out")}>
              {t(
                "本地已退出，但无法确认服务器会话已注销。请重试退出以确认注销。",
                "Signed out locally, but the server session could not be confirmed as revoked. Retry sign out to confirm revocation.",
              )}
            </ErrorState>
          )}
          <div className="blog-auth-card">
            {identity}
            {session.phase === "error" ? (
              <ErrorState onRetry={() => void session.restore()}>
                {t("无法恢复管理员会话。", "Unable to restore administrator session.")}
              </ErrorState>
            ) : <LoginPage login={login} />}
          </div>
        </div>
      </div>
    );
  }

  const logoutLabel = logoutPending ? t("正在退出…", "Signing out…") : t("退出", "Sign out");
  return (
    <AdminApplicationContext.Provider value={{
      client,
      session: session.session,
      notify,
      accountUpdated: () => setAccountUpdated(true),
    }}>
      <div className="blog-admin-shell">
        <a
          className="blog-skip-link"
          href="#blog-main-content"
          onClick={event => {
            event.preventDefault();
            document.getElementById("blog-main-content")?.focus();
          }}
        >
          {t("跳至正文", "Skip to content")}
        </a>
        <PageHeader>
          <div className="blog-header-navigation-slot">
            <div className="blog-header-brand-navigation">
              {identity}
              <div ref={setHeaderNavigation} style={{ display: "contents" }} />
            </div>
          </div>
          <div className="blog-header-actions" role="group" aria-label={t("全局操作", "Global actions")}>
            <div ref={setHeaderActions} style={{ display: "contents" }} />
            <LanguageToggle />
            <ThemeToggle />
            <IconButton disabled={logoutPending} aria-label={logoutLabel} title={logoutLabel} onClick={() => void logout()}>
              <svg
                aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
              >
                <path d="M9 4H4v16h5m5-12 4 4-4 4M8 12h12" />
              </svg>
            </IconButton>
            <AccountSettings />
          </div>
        </PageHeader>
        {toasts.length > 0 && (
          <div className="blog-toast-stack" role="region" aria-label={t("通知", "Notifications")}>
            {toasts.map(toast => (
              <Toast key={toast.id}>
                <span>{toast.message}</span>
                <IconButton aria-label={t("关闭通知", "Dismiss notification")} onClick={() => dismissToast(toast.id)}>
                  ×
                </IconButton>
              </Toast>
            ))}
          </div>
        )}
        <div className="blog-shell-layout blog-shell-layout--full">
          <main id="blog-main-content" className="blog-shell-main" tabIndex={-1}>
            <ApplicationErrorBoundary resetKey={location}>
              <HeaderNavigationContext.Provider value={headerNavigation}>
                <HeaderActionsContext.Provider value={headerActions}>
                  {routes}
                </HeaderActionsContext.Provider>
              </HeaderNavigationContext.Provider>
            </ApplicationErrorBoundary>
          </main>
        </div>
      </div>
    </AdminApplicationContext.Provider>
  );
}

function ApplicationBootScreen() {
  return <div className="blog-application-boot" role="status" aria-busy="true"
    aria-label={t("正在准备应用…", "Preparing application…")} />;
}

function LoginPage({ login }: { login: (username: string, password: string) => Promise<void> }) {
  const [failure, setFailure] = useState<{ message: string; field?: string } | null>(null);
  const errorId = useId();
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = event.currentTarget;
    for (const name of ["username", "password"]) {
      const input = form.elements.namedItem(name);
      if (input instanceof HTMLInputElement && !input.validity.valid) {
        const requiredMessage = name === "username"
          ? t("请输入用户名。", "Enter your username.")
          : t("请输入密码。", "Enter your password.");
        const message = input.validity.valueMissing ? requiredMessage : validationMessage(input);
        setFailure({ message, field: name });
        input.focus();
        return;
      }
    }
    const data = new FormData(form);
    submitting.current = true;
    setPending(true);
    setFailure(null);
    try {
      await login(String(data.get("username") ?? ""), String(data.get("password") ?? ""));
    } catch {
      setFailure({ message: t("登录失败，请检查用户名和密码后重试。", "Sign in failed. Check your credentials and try again.") });
      const password = form.elements.namedItem("password");
      if (password instanceof HTMLInputElement) {
        password.value = "";
        password.focus();
      }
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }
  const describedBy = failure ? errorId : undefined;
  return (
    <form
      noValidate
      onInvalid={event => event.preventDefault()}
      onInput={() => setFailure(null)}
      onSubmit={event => void submit(event)}
      aria-busy={pending}
    >
      <h1>{t("管理员登录", "Administrator sign in")}</h1>
      <FormField label={t("用户名", "Username")}>
        <TextField
          name="username" autoComplete="username" required maxLength={64} readOnly={pending}
          aria-invalid={failure?.field === "username" || undefined} aria-describedby={describedBy}
        />
      </FormField>
      <FormField label={t("密码", "Password")}>
        <TextField
          name="password" type="password" autoComplete="current-password" required maxLength={1024} readOnly={pending}
          aria-invalid={failure?.field === "password" || undefined} aria-describedby={describedBy}
        />
      </FormField>
      {failure && <ErrorState><span id={errorId}>{failure.message}</span></ErrorState>}
      <Button type="submit" disabled={pending}>
        {pending ? t("正在登录…", "Signing in…") : t("登录", "Sign in")}
      </Button>
    </form>
  );
}

function LanguageToggle() {
  const label = languageLabel();
  return (
    <IconButton aria-label={label} title={label} onClick={switchLanguage}>
      <svg
        aria-hidden="true" width="1em" height="1em" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
      >
        <path d="M3 5h12M9 3v2M6 5c0 5 4 9 8 11M13 5c0 5-4 9-9 12m10 4 4-10 4 10m-6.5-4h5" />
      </svg>
    </IconButton>
  );
}
