import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import AppShell from "./components/AppShell";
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
const PUBLIC_PATHS = new Set(["/", "/login", "/reset-password"]);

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
  const [attendancePrefill, setAttendancePrefill] = useState(null);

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
        if (ok && body.user) {
          setToken(savedToken);
          setUser(body.user);
          setSessionError("");
          const nextHome = body.user.role === "admin" ? "/admin" : "/";
          if (
            body.user.role === "admin" &&
            (window.location.pathname === "/" ||
              window.location.pathname === "/login" ||
              window.location.pathname === "/reset-password")
          ) {
            window.history.replaceState({}, "", nextHome);
            setCurrentPath(nextHome);
          } else if (
            body.user.role !== "admin" &&
            (window.location.pathname === "/login" ||
              window.location.pathname === "/reset-password" ||
              window.location.pathname === "/admin" ||
              window.location.pathname === "/admin/graph" ||
              window.location.pathname === "/admin/hierarchy" ||
              window.location.pathname === "/admin/program" ||
              window.location.pathname === "/admin/programs")
          ) {
            window.history.replaceState({}, "", nextHome);
            setCurrentPath(nextHome);
          }
          return;
        }

        if (status === 401 || status === 403) {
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

  // Keep URL canonical for unauthenticated protected routes and unauthorized role routes
  useEffect(() => {
    if (checkingSession || sessionError) return;
    if (!user) {
      if (!PUBLIC_PATHS.has(window.location.pathname)) {
        window.history.replaceState({}, "", "/login");
      }
      return;
    }

    const homePath = user.role === "admin" ? "/admin" : "/";
    const path = window.location.pathname || "/";
    const isAuthEntry = path === "/login" || path === "/reset-password";
    const isAdminOnlyPath =
      path === "/admin" ||
      path === "/admin/graph" ||
      path === "/admin/hierarchy" ||
      path === "/admin/program" ||
      path === "/admin/programs";
    if (
      isAuthEntry ||
      (user.role === "admin" && path === "/") ||
      (user.role !== "admin" && isAdminOnlyPath)
    ) {
      window.history.replaceState({}, "", homePath);
    }
  }, [checkingSession, sessionError, user, currentPath]);

  function handleLoginSuccess({ token: newToken, user: loggedInUser }) {
    localStorage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
    setUser(loggedInUser);
    setSessionError("");
    navigate(loggedInUser?.role === "admin" ? "/admin" : "/", { replace: true });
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

  const homePath = user.role === "admin" ? "/admin" : "/";
  const isAuthEntry = currentPath === "/login" || currentPath === "/reset-password";
  const isAdminOnlyPath =
    currentPath === "/admin" ||
    currentPath === "/admin/graph" ||
    currentPath === "/admin/hierarchy" ||
    currentPath === "/admin/program" ||
    currentPath === "/admin/programs";
  const effectivePath =
    isAuthEntry ||
    (user.role === "admin" && currentPath === "/") ||
    (user.role !== "admin" && isAdminOnlyPath)
      ? homePath
      : currentPath;

  let content;
  if (effectivePath === "/profile") {
    content = (
      <ProfilePage user={user} token={token} onBack={() => navigate(homePath)} />
    );
  } else if (effectivePath === "/ica") {
    content = (
      <IcaPage user={user} token={token} onGoAttendance={() => navigate(homePath)} />
    );
  } else if (
    effectivePath === "/calendar" &&
    (user.role === "faculty" || user.role === "student")
  ) {
    content = (
      <CalendarPage
        user={user}
        token={token}
        onOpenAttendance={(prefill) => {
          setAttendancePrefill(prefill);
          navigate("/attendance");
        }}
      />
    );
  } else if (user.role === "admin" && effectivePath === "/admin/graph") {
    content = <AdminGraph token={token} onNavigate={navigate} />;
  } else if (user.role === "admin" && effectivePath === "/admin/hierarchy") {
    content = <AdminHierarchy user={user} token={token} onNavigate={navigate} />;
  } else if (
    user.role === "admin" &&
    (effectivePath === "/admin" ||
      ((user.adminType || "super_admin") !== "super_admin" &&
        (effectivePath === "/admin/program" || effectivePath === "/admin/programs")))
  ) {
    const isProgrammesPage = effectivePath === "/admin/program" || effectivePath === "/admin/programs";
    content = (
      <AdminPage
        key={isProgrammesPage ? "admin-program" : "admin-main"}
        user={user}
        token={token}
        onNavigate={navigate}
        programmesOnly={isProgrammesPage}
      />
    );
  } else if (user.role === "faculty" && effectivePath === "/") {
    content = (
      <FacultyHomeDashboard
        user={user}
        onNavigate={navigate}
        onOpenAttendance={(prefill) => {
          setAttendancePrefill(prefill);
          navigate("/attendance");
        }}
      />
    );
  } else if (user.role === "faculty" && effectivePath === "/attendance") {
    content = (
      <FacultyDashboard
        token={token}
        initialPrefill={attendancePrefill}
        onConsumePrefill={() => setAttendancePrefill(null)}
      />
    );
  } else if (user.role === "student" && effectivePath === "/") {
    content = <StudentHomeDashboard user={user} onNavigate={navigate} />;
  } else if (user.role === "student" && effectivePath === "/attendance") {
    content = <StudentDashboard user={user} token={token} />;
  } else {
    content = (
      <div className="dashboard-shell">
        <div className="welcome-card">
          <span className="role-pill">{String(user?.role || "USER").toUpperCase()}</span>
          <h1>Page not found</h1>
          <p>The page &ldquo;{currentPath}&rdquo; does not exist or is not available for your role.</p>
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
    >
      <Suspense fallback={pageFallback}>{content}</Suspense>
    </AppShell>
  );
}

export default App;
