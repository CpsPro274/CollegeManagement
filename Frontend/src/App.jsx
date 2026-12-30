import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppShell from "./components/AppShell";
import { PORTAL_HOME, canAnyInPortal, canInPortal, getUserPortals } from "./utils/rbac";
import { subscribeToEvents } from "./utils/sse";
import "./App.css";

const AdminGraph = lazy(() => import("./pages/AdminGraph"));
const AdminHierarchy = lazy(() => import("./pages/AdminHierarchy"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const CalendarPage = lazy(() => import("./pages/CalendarPage"));
const FacultyDashboard = lazy(() => import("./pages/FacultyDashboard"));
const FacultyHomeDashboard = lazy(() => import("./pages/FacultyHomeDashboard.jsx"));
const IcaPage = lazy(() => import("./pages/IcaPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const StudentDashboard = lazy(() => import("./pages/StudentDashboard"));
const StudentHomeDashboard = lazy(() => import("./pages/StudentHomeDashboard.jsx"));

const pageFallback = (
  <div className="dashboard-shell">
    <div className="welcome-card">
      <p>Loading page...</p>
    </div>
  </div>
);

const TOKEN_KEY = "svkm_token";
const THEME_KEY = "svkm_theme";
const PORTAL_KEY = "svkm_active_portal";
const PUBLIC_PATHS = new Set(["/", "/login", "/reset-password"]);

function isAdminRoute(path) {
  return path === "/admin" || path.startsWith("/admin/");
}

function readStoredPortal() {
  try {
    return sessionStorage.getItem(PORTAL_KEY) || "";
  } catch {
    return "";
  }
}

function writeStoredPortal(portal) {
  try {
    if (portal) {
      sessionStorage.setItem(PORTAL_KEY, portal);
    } else {
      sessionStorage.removeItem(PORTAL_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function normalizeAuthUser(userData, extra = {}) {
  if (!userData) return null;
  return {
    ...userData,
    ...(!Array.isArray(userData.permissions) && Array.isArray(extra.permissions)
      ? { permissions: extra.permissions }
      : {}),
    ...(!userData.portalPermissions && extra.portalPermissions
      ? { portalPermissions: extra.portalPermissions }
      : {}),
    ...(!Array.isArray(userData.portals) && Array.isArray(extra.portals)
      ? { portals: extra.portals }
      : {}),
  };
}

function resolvePortal(user, preferredPortal, path = "") {
  const portals = getUserPortals(user);
  if (portals.length === 0) return null;
  if (path && isAdminRoute(path) && portals.includes("admin")) {
    return "admin";
  }
  if (preferredPortal && portals.includes(preferredPortal)) {
    return preferredPortal;
  }
  const stored = readStoredPortal();
  if (stored && portals.includes(stored)) {
    return stored;
  }
  const rolePortal = user?.role === "admin" ? "admin" : user?.role;
  if (rolePortal && portals.includes(rolePortal)) {
    return rolePortal;
  }
  return portals[0];
}

function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) || "light");
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [user, setUser] = useState(null);
  const [selectedPortal, setSelectedPortal] = useState(() => readStoredPortal());
  const [checkingSession, setCheckingSession] = useState(() =>
    Boolean(localStorage.getItem(TOKEN_KEY))
  );
  const [sessionError, setSessionError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [currentPath, setCurrentPath] = useState(
    () => window.location.pathname || "/"
  );
  const [attendancePrefill, setAttendancePrefill] = useState(null);
  const [adminTab, setAdminTab] = useState(null);
  const [adminOverview, setAdminOverview] = useState({ counts: null, rolesCount: null });

  const availablePortals = useMemo(() => getUserPortals(user), [user]);
  const activePortal = useMemo(
    () => resolvePortal(user, selectedPortal, currentPath),
    [user, selectedPortal, currentPath]
  );
  const activePortalRef = useRef(activePortal);

  useEffect(() => {
    activePortalRef.current = activePortal;
  }, [activePortal]);

  useEffect(() => {
    if (!user) return;
    writeStoredPortal(activePortal || "");
  }, [user, activePortal]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    function handlePopState() {
      const nextPath = window.location.pathname || "/";
      setCurrentPath(nextPath);
      if (isAdminRoute(nextPath) && availablePortals.includes("admin")) {
        setSelectedPortal("admin");
        writeStoredPortal("admin");
      }
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [availablePortals]);

  const navigate = useCallback(
    (to, { replace = false } = {}) => {
      if (isAdminRoute(to) && availablePortals.includes("admin")) {
        setSelectedPortal("admin");
        writeStoredPortal("admin");
      }
      if (window.location.pathname !== to) {
        if (replace) {
          window.history.replaceState({}, "", to);
        } else {
          window.history.pushState({}, "", to);
        }
        setCurrentPath(to);
      }
    },
    [availablePortals]
  );

  const handleSelectPortal = useCallback(
    (portal) => {
      if (!availablePortals.includes(portal)) return;
      setSelectedPortal(portal);
      writeStoredPortal(portal);
      navigate(PORTAL_HOME[portal] || "/");
    },
    [availablePortals, navigate]
  );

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
        if (ok && body.user) {
          const userWithPerms = normalizeAuthUser(body.user, body);
          const currentPathname = window.location.pathname || "/";
          const nextPortal = resolvePortal(
            userWithPerms,
            readStoredPortal(),
            currentPathname
          );
          setToken(savedToken);
          setUser(userWithPerms);
          setSelectedPortal(nextPortal || "");
          if (nextPortal) {
            writeStoredPortal(nextPortal);
          }
          setSessionError("");
          const nextHome = nextPortal ? PORTAL_HOME[nextPortal] || "/" : "/";
          if (
            currentPathname === "/login" ||
            currentPathname === "/reset-password" ||
            (nextPortal === "admin" && currentPathname === "/") ||
            (nextPortal !== "admin" && isAdminRoute(currentPathname))
          ) {
            window.history.replaceState({}, "", nextHome);
            setCurrentPath(nextHome);
          }
          return;
        }

        if (status === 401 || status === 403) {
          localStorage.removeItem(TOKEN_KEY);
          writeStoredPortal("");
          setToken("");
          setUser(null);
          setSelectedPortal("");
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

  // Keep URL canonical for unauthenticated protected routes and unauthorized portal routes
  useEffect(() => {
    if (checkingSession || sessionError) return;
    if (!user) {
      if (!PUBLIC_PATHS.has(window.location.pathname)) {
        window.history.replaceState({}, "", "/login");
      }
      return;
    }

    const homePath = activePortal ? PORTAL_HOME[activePortal] || "/" : "/";
    const path = window.location.pathname || "/";
    const isAuthEntry = path === "/login" || path === "/reset-password";
    const isAdminOnlyPath = isAdminRoute(path);
    if (
      isAuthEntry ||
      (activePortal === "admin" && path === "/") ||
      (activePortal !== "admin" && isAdminOnlyPath)
    ) {
      window.history.replaceState({}, "", homePath);
    }
  }, [checkingSession, sessionError, user, activePortal, currentPath]);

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
            if (!body?.user) return;
            const userWithPerms = normalizeAuthUser(body.user, body);
            const nextPortal = resolvePortal(
              userWithPerms,
              activePortalRef.current,
              window.location.pathname || "/"
            );
            setUser(userWithPerms);
            setSelectedPortal(nextPortal || "");
            writeStoredPortal(nextPortal || "");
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
    const userWithPerms = normalizeAuthUser(loggedInUser, {
      permissions,
      portalPermissions,
      portals,
    });
    localStorage.setItem(TOKEN_KEY, newToken);
    writeStoredPortal("");
    const nextPortal = resolvePortal(userWithPerms, null);
    setToken(newToken);
    setUser(userWithPerms);
    setSelectedPortal(nextPortal || "");
    if (nextPortal) {
      writeStoredPortal(nextPortal);
    }
    setSessionError("");
    const nextHome = nextPortal ? PORTAL_HOME[nextPortal] || "/" : "/";
    navigate(nextHome, { replace: true });
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_KEY);
    writeStoredPortal("");
    setToken("");
    setUser(null);
    setSelectedPortal("");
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

  const homePath = activePortal ? PORTAL_HOME[activePortal] || "/" : "/";
  const isAuthEntry = currentPath === "/login" || currentPath === "/reset-password";
  const isAdminOnlyPath = isAdminRoute(currentPath);
  const effectivePath =
    isAuthEntry ||
    (activePortal === "admin" && currentPath === "/") ||
    (activePortal !== "admin" && isAdminOnlyPath)
      ? homePath
      : currentPath;
  const isSuperAdmin =
    user.role === "admin" && (user.adminType || "super_admin") === "super_admin";
  const portalUser = activePortal
    ? {
        ...user,
        role: activePortal,
        permissions: Array.isArray(user?.portalPermissions?.[activePortal])
          ? user.portalPermissions[activePortal]
          : user?.permissions,
      }
    : user;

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
            onClick={() => navigate(homePath, { replace: true })}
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
      <ProfilePage user={user} token={token} onBack={() => navigate(homePath)} />
    );
  } else if (!activePortal) {
    content = renderAccessDenied("You do not have access to any portal.");
  } else if (effectivePath === "/ica") {
    content = canAnyInPortal(user, ["ica:read", "ica:write"], activePortal) ? (
      <IcaPage
        key={`ica-${activePortal}`}
        user={portalUser}
        token={token}
        onGoAttendance={() => navigate(homePath)}
      />
    ) : (
      renderAccessDenied()
    );
  } else if (
    effectivePath === "/calendar" &&
    (activePortal === "faculty" || activePortal === "student")
  ) {
    content = canAnyInPortal(
      user,
      ["timetable:read", "tests:read", "tests:create", "tests:attempt"],
      activePortal
    ) ? (
      <CalendarPage
        key={`calendar-${activePortal}`}
        user={portalUser}
        token={token}
        onOpenAttendance={(prefill) => {
          setAttendancePrefill(prefill);
          navigate("/attendance");
        }}
      />
    ) : (
      renderAccessDenied()
    );
  } else if (activePortal === "admin" && effectivePath === "/admin/graph") {
    content = canAnyInPortal(user, ["hierarchy:read", "hierarchy:manage"], "admin") ? (
      <AdminGraph user={user} token={token} onNavigate={navigate} />
    ) : (
      renderAccessDenied()
    );
  } else if (activePortal === "admin" && effectivePath === "/admin/hierarchy") {
    content = canAnyInPortal(user, ["hierarchy:read", "hierarchy:manage"], "admin") ? (
      <AdminHierarchy user={user} token={token} onNavigate={navigate} />
    ) : (
      renderAccessDenied()
    );
  } else if (
    activePortal === "admin" &&
    (effectivePath === "/" ||
      effectivePath === "/admin" ||
      (!isSuperAdmin &&
        (effectivePath === "/admin/program" || effectivePath === "/admin/programs")))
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
  } else if (activePortal === "faculty" && effectivePath === "/") {
    content = canAnyInPortal(
      user,
      ["attendance:read", "attendance:mark", "ica:read", "tests:read", "timetable:read"],
      "faculty"
    ) ? (
      <FacultyHomeDashboard
        user={user}
        onNavigate={navigate}
        onOpenAttendance={(prefill) => {
          setAttendancePrefill(prefill);
          navigate("/attendance");
        }}
      />
    ) : (
      renderAccessDenied()
    );
  } else if (activePortal === "faculty" && effectivePath === "/attendance") {
    content = canAnyInPortal(
      user,
      ["attendance:read", "attendance:mark", "attendance:update"],
      "faculty"
    ) ? (
      <FacultyDashboard
        token={token}
        initialPrefill={attendancePrefill}
        onConsumePrefill={() => setAttendancePrefill(null)}
      />
    ) : (
      renderAccessDenied()
    );
  } else if (activePortal === "student" && effectivePath === "/") {
    content = canAnyInPortal(
      user,
      ["attendance:read", "ica:read", "tests:read", "timetable:read"],
      "student"
    ) ? (
      <StudentHomeDashboard user={user} onNavigate={navigate} />
    ) : (
      renderAccessDenied()
    );
  } else if (activePortal === "student" && effectivePath === "/attendance") {
    content = canInPortal(user, "attendance:read", "student") ? (
      <StudentDashboard user={user} token={token} />
    ) : (
      renderAccessDenied()
    );
  } else {
    content = (
      <div className="dashboard-shell">
        <div className="welcome-card">
          <span className="role-pill">{String(user?.role || "USER").toUpperCase()}</span>
          <h1>Page not found</h1>
          <p>The page &ldquo;{currentPath}&rdquo; does not exist or is not available in this portal.</p>
          <div className="welcome-actions">
            <button
              type="button"
              className="app-action-btn"
              onClick={() => navigate(homePath, { replace: true })}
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
      homePath={homePath}
      user={user}
      userRole={user.role}
      token={token}
      activePortal={activePortal}
      availablePortals={availablePortals}
      onSelectPortal={handleSelectPortal}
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
