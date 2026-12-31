import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import AppShell from "./components/AppShell";
import { canAnyInPortal, getUserPortals } from "./utils/rbac";
import { subscribeToEvents } from "./utils/sse";
import "./App.css";

const AdminGraph = lazy(() => import("./pages/AdminGraph"));
const AdminHierarchy = lazy(() => import("./pages/AdminHierarchy"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const IcaPage = lazy(() => import("./pages/IcaPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));

const pageFallback = (
  <div className="dashboard-shell">
    <div className="welcome-card">
      <p>Loading page...</p>
    </div>
  </div>
);

const TOKEN_KEY = "svkm_token";
const THEME_KEY = "svkm_theme";
const PUBLIC_PATHS = new Set(["/", "/login", "/admin/login", "/reset-password"]);
const ADMIN_HOME = "/admin";

function isAuthPath(path) {
  return path === "/login" || path === "/admin/login" || path === "/reset-password";
}

function normalizeAuthUser(userData, extra = {}) {
  if (!userData) return null;
  const rawAdminPerms =
    userData.portalPermissions?.admin ?? extra.portalPermissions?.admin;
  const adminPerms = Array.isArray(rawAdminPerms)
    ? rawAdminPerms
    : Array.isArray(userData.permissions)
      ? userData.permissions
      : Array.isArray(extra.permissions)
        ? extra.permissions
        : [];
  const hasAdminPortal =
    userData.role === "admin" &&
    (adminPerms.length > 0 ||
      (Array.isArray(userData.portals) && userData.portals.includes("admin")) ||
      (Array.isArray(extra.portals) && extra.portals.includes("admin")));

  return {
    ...userData,
    portals: hasAdminPortal ? ["admin"] : [],
    portalPermissions: { admin: adminPerms },
    permissions: adminPerms,
  };
}

function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) || "light");
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(() =>
    Boolean(localStorage.getItem(TOKEN_KEY))
  );
  const [sessionError, setSessionError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [currentPath, setCurrentPath] = useState(
    () => window.location.pathname || "/"
  );
  const [adminTab, setAdminTab] = useState(null);
  const [adminOverview, setAdminOverview] = useState({ counts: null, rolesCount: null });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    function handlePopState() {
      setCurrentPath(window.location.pathname || "/");
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const navigate = useCallback((to, { replace = false } = {}) => {
    if (window.location.pathname !== to) {
      if (replace) {
        window.history.replaceState({}, "", to);
      } else {
        window.history.pushState({}, "", to);
      }
      setCurrentPath(to);
    }
  }, []);

  function toggleTheme() {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }

  useEffect(() => {
    const savedToken = localStorage.getItem(TOKEN_KEY);
    if (!savedToken) return undefined;

    let active = true;
    fetch("/api/auth/me", {
      headers: { Authorization: `Bearer ${savedToken}` },
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, body };
      })
      .then(({ ok, status, body }) => {
        if (!active) return;
        if (ok && body.user?.role === "admin") {
          const userWithPerms = normalizeAuthUser(body.user, body);
          const currentPathname = window.location.pathname || "/";
          setToken(savedToken);
          setUser(userWithPerms);
          setSessionError("");
          if (isAuthPath(currentPathname) || currentPathname === "/") {
            window.history.replaceState({}, "", ADMIN_HOME);
            setCurrentPath(ADMIN_HOME);
          }
          return;
        }

        if (ok || status === 401 || status === 403) {
          localStorage.removeItem(TOKEN_KEY);
          setToken("");
          setUser(null);
          setSessionError("");
          if (!PUBLIC_PATHS.has(window.location.pathname)) {
            window.history.replaceState({}, "", "/login");
            setCurrentPath("/login");
          }
          return;
        }

        setSessionError(
          body.message || "Unable to verify your session right now. Please retry."
        );
      })
      .catch(() => {
        if (!active) return;
        setSessionError("Unable to reach the server to verify your session.");
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });

    return () => {
      active = false;
    };
  }, [retryCount]);

  // Keep URL canonical for unauthenticated protected routes and auth entry redirects
  useEffect(() => {
    if (checkingSession || sessionError) return;
    if (!user) {
      if (!PUBLIC_PATHS.has(window.location.pathname)) {
        window.history.replaceState({}, "", "/login");
      }
      return;
    }

    const path = window.location.pathname || "/";
    if (isAuthPath(path) || path === "/") {
      window.history.replaceState({}, "", ADMIN_HOME);
    }
  }, [checkingSession, sessionError, user, currentPath]);

  // Subscribe to live RBAC updates so permission changes apply without re-login
  const isAuthenticated = Boolean(user);
  useEffect(() => {
    if (!token || !isAuthenticated) return undefined;
    const unsubscribe = subscribeToEvents(token, {
      rbac_update: () => {
        fetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${token}` },
        })
          .then(async (res) => (res.ok ? res.json().catch(() => null) : null))
          .then((body) => {
            if (!body?.user || body.user.role !== "admin") return;
            setUser(normalizeAuthUser(body.user, body));
          })
          .catch(() => {});
      },
    });
    return unsubscribe;
  }, [token, isAuthenticated]);

  function handleLoginSuccess({
    token: newToken,
    user: loggedInUser,
    permissions,
    portalPermissions,
    portals,
  }) {
    if (!loggedInUser || loggedInUser.role !== "admin") return;
    const userWithPerms = normalizeAuthUser(loggedInUser, {
      permissions,
      portalPermissions,
      portals,
    });
    localStorage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
    setUser(userWithPerms);
    setSessionError("");
    navigate(ADMIN_HOME, { replace: true });
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_KEY);
    setToken("");
    setUser(null);
    setSessionError("");
    navigate("/login", { replace: true });
  }

  function handleRetrySession() {
    setSessionError("");
    setCheckingSession(true);
    setRetryCount((prev) => prev + 1);
  }

  if (checkingSession) {
    return (
      <div className="session-loading">
        <p role="status">Checking session...</p>
      </div>
    );
  }

  if (!user && sessionError) {
    return (
      <div className="session-loading">
        <div className="welcome-card">
          <span className="role-pill">CONNECTION ISSUE</span>
          <h1>Session check failed</h1>
          <p role="alert">{sessionError}</p>
          <div className="welcome-actions">
            <button type="button" className="app-action-btn" onClick={handleRetrySession}>
              Retry
            </button>
            <button type="button" className="logout-btn" onClick={handleLogout}>
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    const authView = currentPath === "/reset-password" ? "reset" : "login";
    return (
      <Suspense fallback={pageFallback}>
        <LoginPage
          onLoginSuccess={handleLoginSuccess}
          theme={theme}
          onToggleTheme={toggleTheme}
          view={authView}
          onViewChange={(nextView) =>
            navigate(nextView === "reset" ? "/reset-password" : "/login")
          }
        />
      </Suspense>
    );
  }

  const hasAdminPortal = getUserPortals(user).includes("admin");
  const effectivePath =
    isAuthPath(currentPath) || currentPath === "/" ? ADMIN_HOME : currentPath;
  const isSuperAdmin =
    user.role === "admin" && (user.adminType || "super_admin") === "super_admin";

  const renderAccessDenied = (
    reason = "You do not have permission to view this page."
  ) => (
    <div className="dashboard-shell">
      <div className="welcome-card">
        <span className="role-pill">ACCESS DENIED</span>
        <h1>Access Denied</h1>
        <p>{reason}</p>
        <div className="welcome-actions">
          <button
            type="button"
            className="app-action-btn"
            onClick={() => navigate(ADMIN_HOME, { replace: true })}
          >
            Return to Dashboard
          </button>
        </div>
      </div>
    </div>
  );

  let content;
  if (effectivePath === "/profile") {
    content = (
      <ProfilePage user={user} token={token} onBack={() => navigate(ADMIN_HOME)} />
    );
  } else if (user.role !== "admin" || !hasAdminPortal) {
    content = renderAccessDenied("You do not have access to the Admin Portal.");
  } else if (effectivePath === "/ica") {
    content = canAnyInPortal(user, ["ica:read", "ica:write"], "admin") ? (
      <IcaPage
        user={user}
        token={token}
        onGoAttendance={() => navigate(ADMIN_HOME)}
      />
    ) : (
      renderAccessDenied()
    );
  } else if (effectivePath === "/admin/graph") {
    content = canAnyInPortal(user, ["hierarchy:read", "hierarchy:manage"], "admin") ? (
      <AdminGraph user={user} token={token} onNavigate={navigate} />
    ) : (
      renderAccessDenied()
    );
  } else if (effectivePath === "/admin/hierarchy") {
    content = canAnyInPortal(user, ["hierarchy:read", "hierarchy:manage"], "admin") ? (
      <AdminHierarchy user={user} token={token} onNavigate={navigate} />
    ) : (
      renderAccessDenied()
    );
  } else if (
    effectivePath === "/admin" ||
    (!isSuperAdmin &&
      (effectivePath === "/admin/program" || effectivePath === "/admin/programs"))
  ) {
    const isProgrammesPage =
      effectivePath === "/admin/program" || effectivePath === "/admin/programs";
    const allowed = isProgrammesPage
      ? canAnyInPortal(user, ["hierarchy:read", "hierarchy:manage", "timetable:manage"], "admin")
      : canAnyInPortal(
          user,
          [
            "users:read",
            "users:manage",
            "attendance:read",
            "rbac:manage",
            "hierarchy:read",
            "hierarchy:manage",
            "ica:read",
            "timetable:manage",
          ],
          "admin"
        );
    content = allowed ? (
      <AdminPage
        key={isProgrammesPage ? "admin-program" : "admin-main"}
        user={user}
        token={token}
        onNavigate={navigate}
        programmesOnly={isProgrammesPage}
        externalTab={isProgrammesPage ? undefined : adminTab}
        onTabChange={isProgrammesPage ? undefined : setAdminTab}
        onOverviewSync={isProgrammesPage ? undefined : setAdminOverview}
      />
    ) : (
      renderAccessDenied()
    );
  } else {
    content = (
      <div className="dashboard-shell">
        <div className="welcome-card">
          <span className="role-pill">{String(user?.role || "USER").toUpperCase()}</span>
          <h1>Page not found</h1>
          <p>The page &ldquo;{currentPath}&rdquo; does not exist in the Admin Portal.</p>
          <div className="welcome-actions">
            <button
              type="button"
              className="app-action-btn"
              onClick={() => navigate(ADMIN_HOME, { replace: true })}
            >
              Return to Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <AppShell
      theme={theme}
      onToggleTheme={toggleTheme}
      onLogout={handleLogout}
      currentPath={effectivePath}
      onNavigate={navigate}
      homePath={ADMIN_HOME}
      user={user}
      userRole={user.role}
      adminTab={adminTab}
      adminOverview={adminOverview}
      onSelectAdminTab={(tab) => {
        setAdminTab(tab);
        if (effectivePath !== "/admin") navigate("/admin");
      }}
    >
      <Suspense fallback={pageFallback}>{content}</Suspense>
    </AppShell>
  );
}

export default App;
