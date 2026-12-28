import { useCallback, useEffect, useRef, useState } from "react";
import ThemeToggle from "./ThemeToggle";
import SvkmLogo from "./SvkmLogo";
import { subscribeToEvents } from "../utils/sse";
import { canAny } from "../utils/rbac";
import { getUserLevelMeta } from "../utils/userLevel";
import "./AppShell.css";

function formatNotifTime(dateStr) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "";
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

const NOTIF_META = {
  QUIZ_ENDED: { label: "Quiz Ended", tone: "teal" },
  QUIZ_PUBLISHED: { label: "Quiz Live", tone: "indigo" },
  TEST_SCHEDULED: { label: "Scheduled", tone: "blue" },
  TEST_RESCHEDULED: { label: "Rescheduled", tone: "amber" },
  TEST_CANCELLED: { label: "Cancelled", tone: "rose" },
};

function AppShell({
  children,
  theme,
  onToggleTheme,
  onLogout,
  currentPath,
  onNavigate,
  homePath = "/",
  user,
  userRole,
  token,
}) {
  const userObj = user || { role: userRole };
  const effectiveRole = user?.role || userRole;
  const isSuperAdmin =
    effectiveRole === "admin" && (user?.adminType || "super_admin") === "super_admin";
  const canDashboard =
    (userRole === "student" || userRole === "faculty") &&
    canAny(userObj, ["attendance:read", "ica:read", "tests:read", "timetable:read"]);
  const canAttendance =
    userRole === "admin"
      ? canAny(userObj, ["users:read", "users:manage", "attendance:read", "rbac:manage"])
      : canAny(userObj, ["attendance:read", "attendance:mark", "attendance:update"]);
  const canIca = canAny(userObj, ["ica:read", "ica:write"]);
  const canCalendar =
    (userRole === "faculty" || userRole === "student") &&
    canAny(userObj, ["timetable:read", "tests:read", "tests:create", "tests:attempt"]);
  const canHierarchy =
    userRole === "admin" && canAny(userObj, ["hierarchy:read", "hierarchy:manage"]);
  const canProgrammes =
    userRole === "admin" &&
    !isSuperAdmin &&
    canAny(userObj, ["hierarchy:read", "hierarchy:manage", "timetable:manage"]);
  const levelMeta = getUserLevelMeta(user || { role: effectiveRole });
  const levelTooltip = [
    user?.name,
    user?.sapId ? `SAP ${user.sapId}` : "",
    levelMeta.label,
    user?.designation,
  ]
    .filter(Boolean)
    .join(" · ");
  const isDashboard =
    (userRole === "student" || userRole === "faculty") && currentPath === "/";
  const isAttendance =
    currentPath === "/attendance" ||
    (userRole === "admin" && currentPath === "/admin");
  const isIca = currentPath === "/ica";
  const isCalendar = currentPath === "/calendar";
  const isGraph = currentPath === "/admin/graph";
  const isHierarchy = currentPath === "/admin/hierarchy";
  const isProfile = currentPath === "/profile";
  const isProgrammes = currentPath === "/admin/program" || currentPath === "/admin/programs";

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const notifWrapRef = useRef(null);

  const canUseNotifications =
    (userRole === "student" || userRole === "faculty") &&
    canAny(userObj, ["notifications:read"]);
  const notifApiBase =
    userRole === "faculty"
      ? "/api/faculty/notifications"
      : userRole === "student"
        ? "/api/student/notifications"
        : null;

  const loadNotifications = useCallback(async () => {
    if (!notifApiBase || !token) return;
    try {
      const res = await fetch(notifApiBase, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // ignore transient polling failure
    }
  }, [notifApiBase, token]);

  useEffect(() => {
    if (!notifApiBase || !token) return undefined;
    let cancelled = false;
    const fetchNow = async () => {
      try {
        const res = await fetch(notifApiBase, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        setNotifications(data.notifications || []);
        setUnreadCount(data.unreadCount || 0);
      } catch {
        // ignore transient polling failure
      }
    };
    fetchNow();
    const unsubscribe = subscribeToEvents(token, {
      notification_update: () => {
        if (!cancelled) fetchNow();
      },
    });
    const intervalId = setInterval(fetchNow, 60000);
    return () => {
      cancelled = true;
      unsubscribe();
      clearInterval(intervalId);
    };
  }, [notifApiBase, token, currentPath]);

  useEffect(() => {
    if (!notifOpen) return undefined;
    const onDocClick = (e) => {
      if (notifWrapRef.current && !notifWrapRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [notifOpen]);

  async function markOneRead(n) {
    if (!n.isRead && token && notifApiBase) {
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
      fetch(`${notifApiBase}/${n.id}/read`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    setNotifOpen(false);
    onNavigate("/calendar");
  }

  async function markAllRead() {
    if (!token || !notifApiBase) return;
    setNotifications((prev) => prev.map((x) => ({ ...x, isRead: true })));
    setUnreadCount(0);
    fetch(`${notifApiBase}/read-all`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }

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
            <SvkmLogo size={30} showText subtitle="Academic Portal" />
          </button>

          <nav className="topbar-nav" aria-label="Main navigation">
            {canDashboard && (
              <button
                type="button"
                className={`topbar-nav-btn ${isDashboard ? "active" : ""}`}
                aria-current={isDashboard ? "page" : undefined}
                onClick={() => onNavigate("/")}
              >
                Dashboard
              </button>
            )}
            {canAttendance && (
              <button
                type="button"
                className={`topbar-nav-btn ${isAttendance ? "active" : ""}`}
                aria-current={isAttendance ? "page" : undefined}
                onClick={() => onNavigate(userRole === "admin" ? homePath : "/attendance")}
              >
                Attendance
              </button>
            )}
            {canIca && (
              <button
                type="button"
                className={`topbar-nav-btn ${isIca ? "active" : ""}`}
                aria-current={isIca ? "page" : undefined}
                onClick={() => onNavigate("/ica")}
              >
                ICA
              </button>
            )}
            {canCalendar && (
              <button
                type="button"
                className={`topbar-nav-btn ${isCalendar ? "active" : ""}`}
                aria-current={isCalendar ? "page" : undefined}
                onClick={() => onNavigate("/calendar")}
              >
                Calendar
              </button>
            )}
            {userRole === "admin" && (
              <>
                {canHierarchy && (
                  <button
                    type="button"
                    className={`topbar-nav-btn ${isGraph ? "active" : ""}`}
                    aria-current={isGraph ? "page" : undefined}
                    onClick={() => onNavigate("/admin/graph")}
                  >
                    Graph
                  </button>
                )}
                {canHierarchy && (
                  <button
                    type="button"
                    className={`topbar-nav-btn ${isHierarchy ? "active" : ""}`}
                    aria-current={isHierarchy ? "page" : undefined}
                    onClick={() => onNavigate("/admin/hierarchy")}
                  >
                    Hierarchy
                  </button>
                )}
                {canProgrammes && (
                  <button
                    type="button"
                    className={`topbar-nav-btn ${isProgrammes ? "active" : ""}`}
                    aria-current={isProgrammes ? "page" : undefined}
                    onClick={() => onNavigate("/admin/program")}
                  >
                    Programmes
                  </button>
                )}
              </>
            )}
          </nav>
        </div>

        <div className="app-topbar-actions">
          {canUseNotifications && (
            <div className="notif-wrap" ref={notifWrapRef}>
              <button
                type="button"
                className="notif-bell-btn"
                aria-label="Test notifications"
                aria-expanded={notifOpen}
                onClick={() => {
                  const next = !notifOpen;
                  setNotifOpen(next);
                  if (next) loadNotifications();
                }}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
                {unreadCount > 0 && (
                  <span className="notif-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
                )}
              </button>
              {notifOpen && (
                <div className="notif-dropdown" role="dialog" aria-label="Notifications">
                  <div className="notif-head">
                    <div className="notif-head-title">
                      <strong>Notifications</strong>
                      {unreadCount > 0 && (
                        <span className="notif-head-pill">{unreadCount} new</span>
                      )}
                    </div>
                    {unreadCount > 0 && (
                      <button type="button" className="notif-mark-all" onClick={markAllRead}>
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="notif-list">
                    {notifications.length === 0 ? (
                      <div className="notif-empty">
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                        </svg>
                        <strong>All caught up</strong>
                        <span>No notifications yet.</span>
                      </div>
                    ) : (
                      notifications.map((n) => {
                        const meta = NOTIF_META[n.type] || { label: "Update", tone: "blue" };
                        return (
                          <button
                            key={n.id}
                            type="button"
                            className={`notif-item ${n.isRead ? "" : "unread"}`}
                            onClick={() => markOneRead(n)}
                          >
                            <div className="notif-item-top">
                              <span className={`notif-type-pill ${meta.tone}`}>{meta.label}</span>
                              <span className="notif-time">{formatNotifTime(n.createdAt)}</span>
                            </div>
                            <div className="notif-item-title-row">
                              {!n.isRead && <span className="notif-unread-dot" aria-hidden="true" />}
                              <strong>{n.title}</strong>
                            </div>
                            <p>{n.message}</p>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            className={`topbar-user-chip ${isProfile ? "active" : ""}`}
            onClick={() => onNavigate("/profile")}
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
