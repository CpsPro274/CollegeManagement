import { useEffect, useState } from "react";
import ThemeToggle from "./ThemeToggle";
import SvkmLogo from "./SvkmLogo";
import { canAnyInPortal } from "../utils/rbac";
import { getUserLevelMeta } from "../utils/userLevel";
import "./AppShell.css";

const NAV_ICONS = {
  attendance: (
    <>
      <path d="M9 11l3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </>
  ),
  ica: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" />
      <line x1="8" y1="17" x2="13" y2="17" />
    </>
  ),
  graph: (
    <>
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="18" cy="18" r="3" />
      <path d="M8.6 16.4 15.4 7.6" />
      <path d="M9 18h6" />
    </>
  ),
  hierarchy: (
    <>
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <rect x="3" y="17" width="6" height="4" rx="1" />
      <rect x="15" y="17" width="6" height="4" rx="1" />
      <path d="M12 7v5" />
      <path d="M6 17v-5h12v5" />
    </>
  ),
  programmes: (
    <>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </>
  ),
};

const ADMIN_NAV_SECTIONS = [
  {
    title: "STRUCTURE",
    items: [
      { tab: "organizations", label: "Organizations", overviewKey: "organizations", perms: ["hierarchy:read", "hierarchy:manage"] },
      { tab: "institutions", label: "Institutions", overviewKey: "institutions", perms: ["hierarchy:read", "hierarchy:manage"] },
      { tab: "colleges", label: "Colleges", overviewKey: "colleges", perms: ["hierarchy:read", "hierarchy:manage"] },
      { tab: "programmes", label: "Programmes", overviewKey: "programmes", perms: ["hierarchy:read", "hierarchy:manage"] },
    ],
  },
  {
    title: "ACADEMICS",
    items: [
      { tab: "subjects", label: "Subjects", overviewKey: "subjects", perms: ["hierarchy:read", "hierarchy:manage"] },
      { tab: "offerings", label: "Offerings", overviewKey: "offerings", perms: ["hierarchy:read", "hierarchy:manage"] },
      { tab: "academic", label: "Academic & Move", overviewKey: "academicRecords", perms: ["hierarchy:read", "hierarchy:manage"] },
      { tab: "enrollments", label: "Enrollments", overviewKey: "enrollments", perms: ["hierarchy:read", "hierarchy:manage"] },
      { tab: "attendance", label: "Attendance", overviewKey: "attendance", perms: ["attendance:read", "hierarchy:manage"] },
      { tab: "ica", label: "ICA", overviewKey: "ica", perms: ["ica:read", "hierarchy:manage"] },
    ],
  },
  {
    title: "ACCESS",
    items: [
      { tab: "users", label: "Users", overviewKey: "users", perms: ["users:read", "users:manage"] },
      { tab: "allocations", label: "Allocations", overviewKey: "allocations", perms: ["hierarchy:read", "hierarchy:manage"] },
      { tab: "rbac", label: "Roles & Permissions", isRbac: true, perms: ["rbac:manage"] },
    ],
  },
];

function AdminTabIcon({ tab }) {
  const props = {
    className: "sidebar-nav-icon",
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  };
  switch (tab) {
    case "organizations":
      return <svg {...props}><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" /><path d="M10 6h4M10 10h4M10 14h4M10 18h4" /></svg>;
    case "institutions":
      return <svg {...props}><path d="M3 21h18M4 10h16M6 10v11M10 10v11M14 10v11M18 10v11M12 3l9 7H3z" /></svg>;
    case "colleges":
      return <svg {...props}><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 7h6M9 11h6M9 15h6" /></svg>;
    case "programmes":
      return <svg {...props}><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" /><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" /></svg>;
    case "subjects":
      return <svg {...props}><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" /></svg>;
    case "offerings":
      return <svg {...props}><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>;
    case "academic":
      return <svg {...props}><path d="M22 10v6M2 10l10-5 10 5-10 5z" /><path d="M6 12v5c3 3 9 3 12 0v-5" /></svg>;
    case "enrollments":
      return <svg {...props}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>;
    case "attendance":
      return <svg {...props}><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>;
    case "ica":
      return <svg {...props}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M9 15h6M9 11h6" /></svg>;
    case "users":
      return <svg {...props}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>;
    case "allocations":
      return <svg {...props}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" /></svg>;
    default:
      return <svg {...props}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>;
  }
}

const ADMIN_NAV_ITEMS = [
  {
    key: "attendance",
    label: "Attendance",
    path: "/admin",
    perms: [
      "users:read",
      "users:manage",
      "attendance:read",
      "rbac:manage",
      "hierarchy:read",
      "hierarchy:manage",
      "ica:read",
      "timetable:manage",
    ],
    isActive: (p) => p === "/admin" || p === "/",
  },
  {
    key: "ica",
    label: "ICA",
    path: "/ica",
    perms: ["ica:read", "ica:write"],
    isActive: (p) => p === "/ica",
  },
  {
    key: "graph",
    label: "Graph",
    path: "/admin/graph",
    perms: ["hierarchy:read", "hierarchy:manage"],
    isActive: (p) => p === "/admin/graph",
  },
  {
    key: "hierarchy",
    label: "Hierarchy",
    path: "/admin/hierarchy",
    perms: ["hierarchy:read", "hierarchy:manage"],
    isActive: (p) => p === "/admin/hierarchy",
  },
  {
    key: "programmes",
    label: "Programmes",
    path: "/admin/program",
    perms: ["hierarchy:read", "hierarchy:manage", "timetable:manage"],
    hideForSuperAdmin: true,
    isActive: (p) => p === "/admin/program" || p === "/admin/programs",
  },
];

function AppShell({
  children,
  theme,
  onToggleTheme,
  onLogout,
  currentPath,
  onNavigate,
  homePath = "/admin",
  user,
  userRole,
  adminTab,
  adminOverview,
  onSelectAdminTab,
}) {
  const userObj = user || { role: userRole };
  const effectiveRole = user?.role || userRole;
  const isSuperAdmin =
    effectiveRole === "admin" && (user?.adminType || "super_admin") === "super_admin";

  const sidebarItems = ADMIN_NAV_ITEMS.filter(
    (item) =>
      (!item.hideForSuperAdmin || !isSuperAdmin) &&
      canAnyInPortal(userObj, item.perms, "admin")
  );

  const levelMeta = getUserLevelMeta(user || { role: effectiveRole });
  const levelTooltip = [
    user?.name,
    user?.sapId ? `SAP ${user.sapId}` : "",
    levelMeta.label,
    user?.designation,
  ]
    .filter(Boolean)
    .join(" · ");
  const isProfile = currentPath === "/profile";

  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setSidebarOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen]);

  function handleNavigate(path) {
    setSidebarOpen(false);
    onNavigate(path);
  }

  return (
    <div className="app-shell">
      <header className="app-topbar" aria-label="Top navigation bar">
        <div className="app-topbar-left">
          <button
            type="button"
            className="sidebar-toggle-btn"
            aria-label={sidebarOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={sidebarOpen}
            aria-controls="app-sidebar"
            onClick={() => setSidebarOpen((open) => !open)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {sidebarOpen ? (
                <>
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </>
              ) : (
                <>
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </>
              )}
            </svg>
          </button>

          <button
            type="button"
            className="app-brand-btn"
            onClick={() => handleNavigate(homePath)}
            title="Go to Dashboard"
          >
            <SvkmLogo size={30} showText subtitle="Admin Portal" />
          </button>
        </div>

        <div className="app-topbar-actions">
          <button
            type="button"
            className={`topbar-user-chip ${isProfile ? "active" : ""}`}
            onClick={() => handleNavigate("/profile")}
            title={levelTooltip || levelMeta.label}
            aria-label={`Account level: ${levelMeta.label}${user?.name ? `, ${user.name}` : ""}. Open profile`}
            data-user-level={levelMeta.key}
          >
            {user?.name && <span className="topbar-user-name">{user.name}</span>}
            <span className={`user-level-tag tone-${levelMeta.tone}`}>{levelMeta.label}</span>
          </button>
          <button
            type="button"
            className={`topbar-nav-btn ${isProfile ? "active" : ""}`}
            aria-current={isProfile ? "page" : undefined}
            onClick={() => handleNavigate("/profile")}
          >
            Profile
          </button>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          <button type="button" className="logout-btn" onClick={onLogout}>
            Logout
          </button>
        </div>
      </header>

      <div className="app-body">
        {sidebarOpen && (
          <div
            className="app-sidebar-backdrop"
            aria-hidden="true"
            onClick={() => setSidebarOpen(false)}
          />
        )}
        <aside
          id="app-sidebar"
          className={`app-sidebar ${sidebarOpen ? "open" : ""}`}
          aria-label="Sidebar navigation"
        >
          <div className="sidebar-drawer-head">
            <SvkmLogo
              size={24}
              showText
              subtitle="Admin Portal"
            />
            <button
              type="button"
              className="sidebar-close-btn"
              aria-label="Close navigation menu"
              onClick={() => setSidebarOpen(false)}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          {!onSelectAdminTab && (
            <div className="sidebar-section-label">Admin Portal</div>
          )}

          {onSelectAdminTab ? (
            <nav className="sidebar-nav" aria-label="Main navigation">
              {ADMIN_NAV_SECTIONS.map((section) => {
                const adminType = userObj?.role === "admin" ? userObj?.adminType || "super_admin" : null;
                const visibleItems = section.items.filter((item) => {
                  if (!canAnyInPortal(userObj, item.perms, "admin")) return false;
                  if (adminType === "org_admin" && item.tab === "organizations") return false;
                  if (adminType === "institute_admin" && (item.tab === "organizations" || item.tab === "institutions")) return false;
                  if (adminType === "college_admin" && (item.tab === "organizations" || item.tab === "institutions" || item.tab === "colleges")) return false;
                  return true;
                });
                if (!visibleItems.length) return null;
                return (
                  <div key={section.title} className="sidebar-admin-group">
                    <div className="sidebar-section-label">{section.title}</div>
                    {visibleItems.map((item) => {
                      const isActive = (currentPath === "/admin" || currentPath === "/") && adminTab === item.tab;
                      const countVal = item.isRbac
                        ? adminOverview?.rolesCount ?? "RBAC"
                        : adminOverview?.counts?.[item.overviewKey]?.active;
                      return (
                        <button
                          key={item.tab}
                          type="button"
                          className={`sidebar-nav-btn ${isActive ? "active" : ""}`}
                          aria-current={isActive ? "page" : undefined}
                          onClick={() => {
                            setSidebarOpen(false);
                            onSelectAdminTab(item.tab);
                          }}
                        >
                          <AdminTabIcon tab={item.tab} />
                          <span className="sidebar-nav-label">{item.label}</span>
                          {countVal !== undefined && countVal !== null && (
                            <span className="sidebar-nav-count">
                              {typeof countVal === "number" ? countVal.toLocaleString() : countVal}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
              {sidebarItems.length > 0 && (
                <div className="sidebar-admin-group">
                  <div className="sidebar-section-label">VIEWS</div>
                  {sidebarItems.map((item) => {
                      const active = item.isActive(currentPath);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          className={`sidebar-nav-btn ${active ? "active" : ""}`}
                          aria-current={active ? "page" : undefined}
                          onClick={() => handleNavigate(item.path)}
                        >
                          <svg
                            className="sidebar-nav-icon"
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.9"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            {NAV_ICONS[item.key]}
                          </svg>
                          <span className="sidebar-nav-label">{item.label}</span>
                        </button>
                      );
                    })}
                </div>
              )}
            </nav>
          ) : (
          <nav className="sidebar-nav" aria-label="Main navigation">
            {sidebarItems.map((item) => {
              const active = item.isActive(currentPath);
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`sidebar-nav-btn ${active ? "active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => handleNavigate(item.path)}
                >
                  <svg
                    className="sidebar-nav-icon"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    {NAV_ICONS[item.key]}
                  </svg>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
          )}
        </aside>
        <main className="app-main">{children}</main>
      </div>
    </div>
  );
}

export default AppShell;
