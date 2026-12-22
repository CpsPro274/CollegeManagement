import ThemeToggle from "./ThemeToggle";
import "./AppShell.css";

function AppShell({
  children,
  theme,
  onToggleTheme,
  onLogout,
  currentPath,
  onNavigate,
  homePath = "/",
  userRole,
}) {
  const isAttendance =
    currentPath === "/" ||
    currentPath === "/attendance" ||
    (userRole === "admin" && currentPath === "/admin");
  const isIca = currentPath === "/ica";
  const isGraph = currentPath === "/admin/graph";
  const isHierarchy = currentPath === "/admin/hierarchy";
  const isProfile = currentPath === "/profile";
  const isProgrammes = currentPath === "/admin/program" || currentPath === "/admin/programs";

  return (
    <div className="app-shell">
      <header className="app-topbar" aria-label="Top navigation bar">
        <div className="app-topbar-left">
          <button
            type="button"
            className="app-brand-btn"
            onClick={() => onNavigate(homePath)}
            title="Go to Dashboard"
          >
            SVKM
          </button>

          <nav className="topbar-nav" aria-label="Main navigation">
            <button
              type="button"
              className={`topbar-nav-btn ${isAttendance ? "active" : ""}`}
              aria-current={isAttendance ? "page" : undefined}
              onClick={() => onNavigate(homePath)}
            >
              Attendance
            </button>
            <button
              type="button"
              className={`topbar-nav-btn ${isIca ? "active" : ""}`}
              aria-current={isIca ? "page" : undefined}
              onClick={() => onNavigate("/ica")}
            >
              ICA
            </button>
            {userRole === "admin" && (
              <>
                <button
                  type="button"
                  className={`topbar-nav-btn ${isGraph ? "active" : ""}`}
                  aria-current={isGraph ? "page" : undefined}
                  onClick={() => onNavigate("/admin/graph")}
                >
                  Graph
                </button>
                <button
                  type="button"
                  className={`topbar-nav-btn ${isHierarchy ? "active" : ""}`}
                  aria-current={isHierarchy ? "page" : undefined}
                  onClick={() => onNavigate("/admin/hierarchy")}
                >
                  Hierarchy
                </button>
                <button
                  type="button"
                  className={`topbar-nav-btn ${isProgrammes ? "active" : ""}`}
                  aria-current={isProgrammes ? "page" : undefined}
                  onClick={() => onNavigate("/admin/program")}
                >
                  Programmes
                </button>
              </>
            )}
          </nav>
        </div>

        <div className="app-topbar-actions">
          <button
            type="button"
            className={`topbar-nav-btn ${isProfile ? "active" : ""}`}
            aria-current={isProfile ? "page" : undefined}
            onClick={() => onNavigate("/profile")}
          >
            Profile
          </button>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          <button type="button" className="logout-btn" onClick={onLogout}>
            Logout
          </button>
        </div>
      </header>
      <main className="app-main">{children}</main>
    </div>
  );
}

export default AppShell;
